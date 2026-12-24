/**
 * E-postutskick — FLERA LEVERANTÖRER, EN FIL, EN ROUTING.
 *
 * - **Amazon SES** (`SES_ACCESS_KEY_ID` + `SES_SECRET_ACCESS_KEY` + `SES_SHARE`) = larmen och
 *   massutskicken, stegvis per mottagare. Default AV — se lib/ses.ts.
 * - **Resend** (`RESEND_API_KEY`) = transaktionellt: välkomst, lösenord, larm,
 *   Pro-mejl. Gratisnivån tar 100 mejl/dygn.
 * - **Brevo** (`BREVO_API_KEY`) = massutskick (`lane: "bulk"`): veckobrevet och
 *   nyhetsmejlen. Gratisnivån tar 300 mejl/dygn. Finns nyckeln inte faller
 *   bulk-lanen tillbaka på Resend — samma mejl, samma mottagare.
 *   ⛔ SEDAN 2026-10-12 SKICKAR VI INTE VIA BREVO (ägarbeslut): Resend är betald
 *   (50 000/mån) och workflowsen sätter inte längre `BREVO_API_KEY`, så bulk går via
 *   Resend. Koden står kvar så att lanen kan slås på igen med en nyckel.
 *
 * VARFÖR (2026-08-30): 92 konton, ~70 med e-post på. Veckobrevet ensamt närmar
 * sig Resends 100/dygn, och den dag ett nyhetsmejl landar samma dag som brevet
 * hade hälften fått `429` — tyst, mitt i loopen. Ett andra Resend-konto var
 * inget alternativ (domänen kan bara DKIM-verifieras en gång per konto-typ, och
 * det är ett kringgående av deras gränser). Två leverantörer med varsin DKIM
 * på scoutr.se är rent.
 *
 * ⛔ ETT MEJL GÅR GENOM EXAKT EN LEVERANTÖR. `lane` är ett vägval, aldrig en
 * spridning — ingen mottagare får samma mejl två gånger.
 *
 * Railway blockerar SMTP-portar → vi kör ALDRIG SMTP i prod (HTTP-API hos båda);
 * nodemailer/SMTP-vägen är borttagen (rensade 6 high-CVE:er).
 *
 * ⛔ INGEN RESERV FRÅN SES TILL RESEND när ett utskick faller: Resends gratisnivå är 100/dygn,
 * och en kö av larm hade ätit upp den och tystat lösenordsmejlen. Larmkön försöker om själv.
 *
 * ⛔ I PRODUKTION är en saknad nyckel ett FEL, inte konsolläge. Utskicken kastar
 * `MailError` med en dom om felet är permanent, så anroparen kan säga sanningen
 * (registreringen) och köerna slippa studsa mot samma adress tre gånger.
 */
import { maskEmail, maskEmails } from "@/lib/log-mask";
import { inSesShare, sesConfig, sesFetch, sesShare } from "@/lib/ses";

/**
 * Vilken lane mejlet går i. `bulk` = icke-transaktionellt massutskick (ska
 * ALLTID bära `unsubscribeUrl`). `alert` = restock- och prislarm: volymen, och den
 * enda transaktionella posten som får gå via SES. Allt annat är kontomejl (Resend).
 */
export type MailLane = "transactional" | "alert" | "bulk";

export interface MailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Default `transactional` (Resend). `alert`/`bulk` → SES för andelen `SES_SHARE`. */
  lane?: MailLane;
  /** Svar går hit i stället för EMAIL_REPLY_TO (kontaktformuläret: avsändarens adress). */
  replyTo?: string;
  /**
   * Avregistreringslänk för ICKE-transaktionella utskick (veckobrevet).
   *
   * ⛔ SÄTTS BARA PÅ MASSUTSKICK. Ett `List-Unsubscribe` på ett lösenords-
   * återställningsmejl erbjuder mottagaren att avanmäla sig från något hen inte
   * prenumererar på, och gör headern meningslös där den betyder något.
   *
   * Finns den byggs BÅDA headrarna (`List-Unsubscribe` +
   * `List-Unsubscribe-Post`) här — RFC 8058 kräver att URL:en tar en POST, och
   * en av dem utan den andra ger Gmail/Outlook ingen ett-klicks-knapp alls.
   * Att bygga dem på ETT ställe är hela poängen: två anropare hade formaterat
   * vinkelparenteserna olika och den ena hade tyst tappat knappen.
   */
  unsubscribeUrl?: string;
}

export type MailProvider = "resend" | "brevo" | "ses";

/**
 * `id` = leverantörens meddelande-id, det enda handtaget till om mejlet KOM FRAM.
 * Saknas i konsolläge (inget mejl skickades) — anroparen måste tåla det.
 * `provider` säger vilken pipa det gick genom — det är vad man behöver veta när
 * man letar efter det i rätt konsol.
 */
export interface MailResult {
  id?: string;
  provider?: MailProvider;
}

/**
 * Fel från ett utskick, med en DOM om det är lönt att försöka igen.
 * `permanent` = mottagaren eller innehållet är fel och blir aldrig rätt av ett
 * omförsök. Varje sådant omförsök är ännu en hård studs mot scoutr.se:s
 * avsändarrykte — därför slutar `dispatchPendingAlerts` genast på permanenta fel.
 *
 * ⛔ Adresser maskas redan här: leverantörens svar kan citera mottagaren (SES gör det i
 * sandlådan), och larmjobbens loggar ligger öppet i GitHub Actions.
 */
export class MailError extends Error {
  readonly permanent: boolean;
  readonly status?: number;

  constructor(message: string, opts: { permanent: boolean; status?: number }) {
    super(maskEmails(message));
    this.name = "MailError";
    this.permanent = opts.permanent;
    this.status = opts.status;
  }
}

/** Ska det här felet INTE försökas igen? Okända fel räknas som övergående. */
export function isPermanentMailError(err: unknown): boolean {
  return err instanceof MailError && err.permanent;
}

// ⛔ `||`, ALDRIG `??`. GitHub Actions expanderar `${{ vars.EMAIL_FROM }}` till TOM
// STRÄNG när repo-variabeln inte finns — och `"" ?? default` är `""`, inte defaulten.
// Avsändaren blev alltså tom och Resend svarade `422 "The domain is invalid"`.
// Upptäckt 2026-08-16 vid första skarpa provutskicket av veckobrevet; felet var
// LATENT i scrape-alls pro-expiry-steg (samma `vars.EMAIL_FROM`), som bara mejlar
// när någon faktiskt håller på att förlora Pro — dvs det hade slagit till först i
// exakt det ögonblick meddelandet betyder något, och tyst, bakom continue-on-error.
// Samma familj som `variantLabel`-vakten 07-28: ett fält som FINNS men är tomt
// passerar en vakt som bara letar efter att det saknas.
const FROM = process.env.EMAIL_FROM || "Scoutr <noreply@scoutr.se>";
// Avsändaren är noreply@ (DKIM-signerad via Resend på scoutr.se). Men användare
// svarar ändå på larmmejlen ("priset har sjunkit" → "har ni kvar den?"). Utan
// reply_to landar svaret på noreply@, som inte finns i Google Workspace → studs
// med "user unknown" och frågan når oss aldrig. Peka svaren på den bemannade lådan.
// `||` av samma skäl som FROM ovan — en tom variabel är inte ett val, den är ett hål.
const REPLY_TO = process.env.EMAIL_REPLY_TO || "hej@scoutr.se";

/**
 * Konsolläge är ett UTTRYCKLIGT val (EMAIL_MODE=console) eller utveckling utan
 * nyckel. ⛔ En SAKNAD nyckel i PRODUKTION är INTE konsolläge: då blev varje
 * utskick en tyst lyckad no-op, och registreringen svarade "kolla din inkorg"
 * om ett mejl som aldrig lämnade servern. I prod ska det smälla i stället —
 * se `sendMail` nedan.
 */
function isConsoleMode(): boolean {
  if (process.env.EMAIL_MODE === "console") return true;
  return !process.env.RESEND_API_KEY && !process.env.BREVO_API_KEY && process.env.NODE_ENV !== "production";
}

/**
 * Vägvalet. Larm och bulk går till SES för mottagarna i `SES_SHARE`; annars går bulk till
 * Brevo när nyckeln finns och allt annat till Resend. `null` = ingen leverantör alls.
 * Utan `to` (skriptens förhandskoll) svarar den SES bara när ALLA går dit.
 */
export function providerFor(input: Pick<MailInput, "lane"> & { to?: string }): MailProvider | null {
  if ((input.lane === "alert" || input.lane === "bulk") && sesConfig()) {
    if (input.to ? inSesShare(input.to) : sesShare() >= 100) return "ses";
  }
  if (input.lane === "bulk" && process.env.BREVO_API_KEY) return "brevo";
  if (process.env.RESEND_API_KEY) return "resend";
  return null;
}

/** "Scoutr <noreply@scoutr.se>" → { name, email }. Brevo tar sender som objekt. */
function parseAddress(value: string): { name?: string; email: string } {
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(value);
  if (m) return { ...(m[1]?.trim() ? { name: m[1].trim() } : {}), email: m[2].trim() };
  return { email: value.trim() };
}

/**
 * API-nyckeln som HEADER-VÄRDE. `.trim()` tar bort radbrytningar OCH U+FEFF (BOM):
 * `gh secret set` via en PowerShell-pipe skrev 2026-08-30 in nyckeln med en
 * ledande BOM, och `fetch` vägrade då bygga headern ("Cannot convert argument to
 * a ByteString … 65279"). Ett osynligt tecken i en hemlighet är omöjligt att se i
 * GitHubs UI — därför städas det här, inte i den som sätter hemligheten.
 */
function apiKey(name: "RESEND_API_KEY" | "BREVO_API_KEY"): string {
  return String(process.env[name] || "").trim();
}

/** Samma dom för båda leverantörerna: 4xx utom 408/429 = permanent, 5xx = försök igen. */
function permanentStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function sendViaBrevo(input: MailInput): Promise<MailResult> {
  let res: Response;
  try {
    res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": apiKey("BREVO_API_KEY"),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: parseAddress(FROM),
        replyTo: parseAddress(input.replyTo || REPLY_TO),
        to: [{ email: input.to }],
        subject: input.subject,
        htmlContent: input.html,
        textContent: input.text,
        // Samma två headrar som Resend-vägen — se kommentaren i MailInput.
        ...(input.unsubscribeUrl
          ? {
              headers: {
                "List-Unsubscribe": `<${input.unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
      }),
    });
  } catch (err) {
    throw new MailError(`Brevo onåbar: ${String(err)}`, { permanent: false });
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new MailError(`Brevo ${res.status}: ${body}`, {
      permanent: permanentStatus(res.status),
      status: res.status,
    });
  }

  // Brevo kvitterar med `messageId`. Ett trasigt svar får ALDRIG fälla ett utskick
  // som redan är kvitterat med 2xx — samma regel som Resend-vägen.
  try {
    const body = (await res.json()) as { messageId?: unknown };
    return {
      id: typeof body.messageId === "string" ? body.messageId : undefined,
      provider: "brevo",
    };
  } catch {
    return { provider: "brevo" };
  }
}

async function sendViaResend(input: MailInput): Promise<MailResult> {
  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey("RESEND_API_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM,
        reply_to: input.replyTo || REPLY_TO,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        // Ett-klicks-avanmälan (RFC 8058). Gmail och Outlook visar då sin egen
        // "Avsluta prenumeration"-knapp bredvid avsändaren och POST:ar till
        // URL:en — mottagaren behöver aldrig öppna mejlet. Utan headern är
        // spamknappen enda vägen ut, och den kostar avsändarryktet.
        ...(input.unsubscribeUrl
          ? {
              headers: {
                "List-Unsubscribe": `<${input.unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
      }),
    });
  } catch (err) {
    // Nätverksfel (DNS, timeout, Resend nere) → övergående, försök igen senare.
    throw new MailError(`Resend onåbar: ${String(err)}`, { permanent: false });
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // 4xx = VÅR begäran är fel (ogiltig mottagare, avvisad/ej verifierad domän,
    // trasig payload) och blir inte rätt av ett omförsök. Undantagen är 408 och
    // 429 — de säger "för snabbt", inte "fel". 5xx = Resends problem → försök igen.
    throw new MailError(`Resend ${res.status}: ${body}`, {
      permanent: permanentStatus(res.status),
      status: res.status,
    });
  }

  // Id:t är frivilligt för anroparen men obligatoriskt för den som vill kunna
  // fråga "kom det fram?". ⛔ Ett trasigt svar får ALDRIG fälla ett utskick som
  // Resend redan kvitterat med 2xx — mejlet ÄR skickat, vi vet bara inte vart
  // vi ska ringa och fråga om det.
  try {
    const body = (await res.json()) as { id?: unknown };
    return { id: typeof body.id === "string" ? body.id : undefined, provider: "resend" };
  } catch {
    return { provider: "resend" };
  }
}

/**
 * Amazon SES. Exporterad för provskriptet (scripts/send-ses-test.ts), som måste kunna
 * skicka via SES medan `SES_SHARE` är 0. Allt annat går via `sendMail`.
 */
export async function sendViaSes(input: MailInput): Promise<MailResult> {
  const cfg = sesConfig();
  if (!cfg) throw new MailError("SES-nycklarna saknas.", { permanent: false });

  const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
  let res: Response;
  try {
    res = await sesFetch(
      {
        method: "POST",
        segments: ["v2", "email", "outbound-emails"],
        body: JSON.stringify({
          FromEmailAddress: FROM,
          ReplyToAddresses: [input.replyTo || REPLY_TO],
          Destination: { ToAddresses: [input.to] },
          Content: {
            Simple: {
              Subject: utf8(input.subject),
              Body: { Html: utf8(input.html), Text: utf8(input.text) },
              // Samma två headrar som de andra vägarna — se kommentaren i MailInput.
              ...(input.unsubscribeUrl
                ? {
                    Headers: [
                      { Name: "List-Unsubscribe", Value: `<${input.unsubscribeUrl}>` },
                      { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
                    ],
                  }
                : {}),
            },
          },
        }),
      },
      cfg
    );
  } catch (err) {
    throw new MailError(`SES onåbar: ${String(err)}`, { permanent: false });
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // ⛔ INTE samma dom som de andra: hos SES är de flesta 4xx KONTOTS fel (sandlåda, pausat
    // utskick, fel nyckel, overifierad domän), inte mottagarens. Bara en trasig begäran är
    // permanent. Döda adresser stoppas av spärrlistan, aldrig av svarskoden.
    const type = res.headers.get("x-amzn-errortype") ?? "";
    throw new MailError(`SES ${res.status} ${type}: ${body}`, {
      permanent: res.status === 400 && type.startsWith("BadRequestException"),
      status: res.status,
    });
  }

  // Ett trasigt svar får ALDRIG fälla ett utskick som redan kvitterats med 2xx.
  try {
    const body = (await res.json()) as { MessageId?: unknown };
    return { id: typeof body.MessageId === "string" ? body.MessageId : undefined, provider: "ses" };
  } catch {
    return { provider: "ses" };
  }
}

export async function sendMail(input: MailInput): Promise<MailResult> {
  if (isConsoleMode()) {
    console.log(
      [
        "────────────────────────────────────────",
        "[mailer] EMAIL_MODE=console — mejl loggas i stället för att skickas",
        // Maskad även här: saknas nyckeln i ett Actions-jobb hamnar det här i en publik logg.
        `Till:    ${maskEmail(input.to)}`,
        `Ämne:    ${input.subject}`,
        "",
        input.text,
        "────────────────────────────────────────",
      ].join("\n")
    );
    return {};
  }
  const provider = providerFor(input);
  if (!provider) {
    // Prod utan nyckel: skrik. Ett tyst "skickat" är värre än ett fel — då tror
    // både användaren och koden att mejlet är på väg. Övergående, inte permanent:
    // felet ligger i konfigurationen och lagas genom att nyckeln sätts.
    console.error(
      `[mailer] RESEND_API_KEY saknas i produktion — utskicket till ${maskEmail(input.to)} ("${input.subject}") gick ALDRIG iväg.`
    );
    throw new MailError("RESEND_API_KEY saknas i produktion — inga mejl kan skickas.", {
      permanent: false,
    });
  }
  if (provider === "ses") return sendViaSes(input);
  return provider === "brevo" ? sendViaBrevo(input) : sendViaResend(input);
}
