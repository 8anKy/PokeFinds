/**
 * Tradera-värdet i samlingen (src/jobs/settle-collection-values.ts → settleTraderaValues). Körs
 * nattligen inne i settle-collection-values; det här är den manuella vägen:
 *   node scripts/with-prod-db.mjs npx tsx scripts/settle-tradera-values.ts
 */
import { ensureDbAwake } from "../src/lib/db";
import { exitJob } from "../src/lib/job-exit";
import { settleTraderaValues } from "../src/jobs/settle-collection-values";

ensureDbAwake()
  .then(() => settleTraderaValues())
  .then((r) => console.log(`[settle-tradera] ${r.priced} produkter fick ny sålt-median, ${r.snapshots} graf-punkter (ägda).`))
  .catch((e) => {
    console.error("[settle-tradera] misslyckades:", e);
    process.exitCode = 1;
  })
  .finally(() => void exitJob(process.exitCode === 1 ? 1 : 0));
