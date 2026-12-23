/**
 * Självtest av Amazon SES från Actions (src/lib/ses-check.ts), oberoende av `SES_SHARE`.
 * Körs via .github/workflows/ses-test.yml, som sedan kör samma prov från Railway.
 */
import { runSesCheck } from "../src/lib/ses-check";

runSesCheck("GitHub Actions")
  .then((r) => {
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exit(1);
  })
  .catch((e) => {
    console.error("Misslyckades:", e);
    process.exit(1);
  });
