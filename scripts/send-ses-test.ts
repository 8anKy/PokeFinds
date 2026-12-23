/**
 * ETT provmejl via Amazon SES, oberoende av `SES_SHARE` — inget annat utskick påverkas.
 * Körs via .github/workflows/ses-test.yml (nycklarna finns bara där och i Railway).
 *
 * Mottagaren är vår egen publika adress: i SES sandlåda går det bara att skicka till verifierade
 * adresser, och hela scoutr.se är verifierad. ⛔ Skriv aldrig in en privat adress — repot och
 * Actions-loggarna är publika.
 */
import { sendViaSes } from "../src/lib/mailer";

const TO = "hej@scoutr.se";

sendViaSes({
  to: TO,
  subject: "Prov: Scoutr skickar via Amazon SES",
  html: "<p>Det här är ett provmejl från Scoutr, skickat via Amazon SES.</p><p>Kom det till inkorgen och inte till skräpposten fungerar allt som det ska.</p>",
  text: "Det här är ett provmejl från Scoutr, skickat via Amazon SES.\n\nKom det till inkorgen och inte till skräpposten fungerar allt som det ska.",
})
  .then((r) => console.log(`Skickat till ${TO} via ${r.provider}. Id: ${r.id ?? "(saknas)"}`))
  .catch((e) => {
    console.error("Misslyckades:", e);
    process.exit(1);
  });
