/**
 * ENGÅNGSUTSKICK: "restock-larmen via mejl är pausade" (2026-08-23).
 *
 * ⛔ STANDARDLÄGET ÄR FÖRHANDSGRANSKNING TILL ÄGAREN, ALDRIG MASSUTSKICK. Ett
 * massutskick går inte att ta tillbaka, och det här mejlet meddelar en
 * FÖRSÄMRING — formuleringen måste vara godkänd av en människa först. Skarpt
 * utskick kräver `--send-to-all` OCH en bekräftad mottagarlista i utskriften.
 *
 * Mottagare vid `--send-to-all`: konton med `notificationSettings.email = true`.
 * ⛔ `coalesce(..., true)` av samma skäl som defaulten i schemat: saknas nyckeln
 * i JSON:en är e-post PÅ, och ett `= 'true'`-filter hade tyst hoppat över dem.
 *
 * Kör:
 *   node scripts/with-prod-db.mjs npx tsx scripts/send-restock-paused-notice.ts
 *   node scripts/with-prod-db.mjs npx tsx scripts/send-restock-paused-notice.ts --send-to-all
 */
import { prisma } from "@/lib/db";
import { sendMail } from "@/lib/mailer";
import { restockPausedEmail } from "@/emails/templates";
import { maskEmail, maskEmails, maskError } from "@/lib/log-mask";

const OWNER = "milostheking88@gmail.com";
const sendToAll = process.argv.includes("--send-to-all");
/** Skicka bara till EN mottagare (användar-id eller adress) — för att komplettera efter ett delvis misslyckat utskick. */
const only = /--only=(\S+)/.exec(process.argv.join(" "))?.[1];

/**
 * ⛔ RESEND TAR MAX 10 REQUESTS/SEKUND. Utskicket 2026-08-23 sköt iväg 61 mejl i en
 * loop utan paus och fick `429 rate_limit_exceeded` på ett av dem — mottagaren blev
 * tyst utan mejl medan körningen ändå rapporterade "Klart". 150 ms mellan varje ger
 * ~6,7/s, med marginal under taket, och 61 mejl tar under 10 sekunder.
 * ⛔ Sänk inte pausen "för att det går fortare" — den som faller bort märks inte.
 */
const SEND_GAP_MS = 150;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // ⛔ KONSOLLÄGE ÄR INTE ETT UTSKICK. Utan RESEND_API_KEY (och utan
  // NODE_ENV=production, vilket tsx i Actions inte har) LOGGAR `sendMail` mejlet och
  // returnerar UTAN fel — körningen blir grön och ingen får något. Samma lögn som
  // Discord-provutskicket 2026-08-14 och veckobrevets egen vakt finns för att
  // förhindra. Gäller BÅDA lägena: en förhandsgranskning som aldrig når ägarens
  // inkorg är lika värdelös som ett massutskick som inte går iväg.
  if (process.env.EMAIL_MODE === "console" || !process.env.RESEND_API_KEY) {
    throw new Error(
      "Mailern går i konsolläge (EMAIL_MODE=console eller RESEND_API_KEY saknas) — " +
        "utskicket avbryts hellre än rapporterar grönt utan att skicka något. " +
        "RESEND_API_KEY finns bara i Railway och som Actions-secret, INTE i .env: " +
        "kör via .github/workflows/restock-paused-notice.yml."
    );
  }

  const recipients = await prisma.$queryRawUnsafe<{ id: string; email: string; name: string | null }[]>(
    `select id, email, name from "User"
     where coalesce((("notificationSettings")->>'email')::boolean, true) = true
     order by email`
  );
  console.log(`Mottagare med e-post PÅ: ${recipients.length}`);

  if (!sendToAll) {
    // Förhandsgranskning: ETT mejl, till ägaren, med ägarens eget namn.
    const me = recipients.find((r) => r.email === OWNER);
    const mail = restockPausedEmail(me?.name?.split(" ")[0] ?? "Milos");
    console.log(`\n--- FÖRHANDSGRANSKNING (skickas BARA till ${OWNER}) ---`);
    console.log(`Ämne: ${mail.subject}\n`);
    console.log(mail.text);
    const res = await sendMail({ to: OWNER, subject: `[FÖRHANDSGRANSKNING] ${mail.subject}`, html: mail.html, text: mail.text });
    console.log(`\nSkickat till ${OWNER}. Resend-id: ${res.id ?? "(konsolläge — inget mejl skickades)"}`);
    console.log(`\nSkarpt utskick till ${recipients.length} mottagare: lägg till --send-to-all`);
    return;
  }

  const targets = only ? recipients.filter((r) => r.id === only || r.email === only) : recipients;
  if (only && targets.length === 0) throw new Error(`--only=${maskEmails(only)} matchar ingen mottagare med e-post PÅ.`);
  if (only) console.log(`--only=${maskEmails(only)} → ${targets.length} mottagare`);

  let ok = 0, failed = 0;
  const retryable: string[] = [];
  for (const r of targets) {
    const mail = restockPausedEmail(r.name?.split(" ")[0] ?? "där");
    try {
      // ⛔ MEDVETET UTAN `unsubscribeUrl`. Två skäl, och de drar åt samma håll:
      //
      // 1. `UnsubscribeType` har EXAKT ETT värde — "weekly" (lib/unsubscribe-token.ts).
      //    Att återanvända det här hade gett mottagaren en knapp som säger "sluta
      //    skicka det här" men som i själva verket avanmäler VECKOBREVET. En
      //    avregistreringslänk som stänger av fel sak är värre än ingen alls.
      // 2. Det här ÄR ingen marknadsföring: det är ett driftmeddelande om en
      //    funktion på mottagarens EGET konto som slutat fungera. Sådana får (och
      //    bör) gå ut till befintliga användare utan avanmälan — jämför
      //    lösenordsåterställning, inte veckobrevet.
      //
      // Behöver utskicket ändå en avanmälan: lägg till en EGEN typ i
      // UnsubscribeType + TYPES och hantera den i /api/unsubscribe. Återanvänd
      // ALDRIG "weekly".
      await sendMail({ ...mail, to: r.email });
      ok++;
    } catch (e) {
      failed++;
      // ⛔ Actions-loggen är publik: id och maskad adress, aldrig adressen (lib/log-mask.ts).
      retryable.push(r.id);
      console.error(`FEL ${r.id} (${maskEmail(r.email)}): ${maskError(e).slice(0, 120)}`);
    }
    await sleep(SEND_GAP_MS);
  }
  console.log(`Klart: ${ok} skickade, ${failed} misslyckades.`);
  // ⛔ EN TYST DELFRAMGÅNG ÄR DET FARLIGA UTFALLET. Skriv ut exakt vilka som ska köras
  // om, och FAILA rött — annars ser körningen grön ut och ingen kompletterar.
  if (failed > 0) {
    console.error(`
Kör om dessa: ${retryable.map((id) => `--only=${id}`).join(" ")}`);
    process.exitCode = 1;
  }
}

main().finally(() => prisma.$disconnect());
