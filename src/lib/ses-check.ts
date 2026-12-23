/**
 * Självtest för Amazon SES, oberoende av `SES_SHARE` — inget riktigt utskick påverkas och databasen rörs inte.
 *
 * Körs från BÅDA platserna som skickar larm: Actions (scripts/send-ses-test.ts) och Railway
 * (/api/cron/ses-check). Nyckeln ligger på två ställen, och en felklistrad kopia märks annars först
 * när larm uteblir — det finns med flit ingen reserv från SES till Resend.
 *
 * ⛔ Mottagarna är HÅRDKODADE: vår egen publika adress + Amazons simulator (räknas inte mot vårt rykte).
 * Ta aldrig emot en adress utifrån, och skriv aldrig in en privat — repot och loggarna är publika.
 */
import { sendViaSes } from "@/lib/mailer";
import { deleteSuppressed, listSuppressed, sesConfig, sesShare } from "@/lib/ses";

const OWN_INBOX = "hej@scoutr.se";
const SIMULATOR = ["success", "bounce", "complaint"].map((n) => `${n}@simulator.amazonses.com`);

export interface SesCheckResult {
  ok: boolean;
  share: number;
  steps: { step: string; ok: boolean; detail?: string }[];
}

export async function runSesCheck(from: string): Promise<SesCheckResult> {
  const steps: SesCheckResult["steps"] = [];
  const run = async (step: string, fn: () => Promise<string | undefined>) => {
    try {
      steps.push({ step, ok: true, detail: await fn() });
    } catch (e) {
      steps.push({ step, ok: false, detail: String(e instanceof Error ? e.message : e).slice(0, 300) });
    }
  };

  const text = `Det här är ett provmejl från Scoutr, skickat via Amazon SES från ${from}.`;
  const mail = (to: string) => ({
    to,
    subject: `Prov: Amazon SES från ${from}`,
    html: `<p>${text}</p>`,
    text,
    unsubscribeUrl: "https://scoutr.se/installningar",
  });

  await run("egen inkorg", async () => (await sendViaSes(mail(OWN_INBOX))).id);
  for (const to of SIMULATOR) await run(to.split("@")[0], async () => (await sendViaSes(mail(to))).id);
  await run("läsa spärrlistan", async () => {
    const cfg = sesConfig();
    if (!cfg) throw new Error("SES-nycklarna saknas.");
    return `${(await listSuppressed(cfg)).length} adresser`;
  });
  // Borttagningen är GDPR-halvan av nattsynken. En simulatoradress är aldrig ett konto; 404 räknas som ok.
  await run("ta bort ur spärrlistan", async () => {
    const cfg = sesConfig();
    if (!cfg) throw new Error("SES-nycklarna saknas.");
    for (const to of SIMULATOR) await deleteSuppressed(to, cfg);
    return undefined;
  });

  return { ok: steps.every((s) => s.ok), share: sesShare(), steps };
}
