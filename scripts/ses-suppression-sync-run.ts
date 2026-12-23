/**
 * CLI-wrapper för SES spärrlista → User.emailSuppressedAt (nattligt via scrape-all.yml).
 * Kör: npx tsx scripts/ses-suppression-sync-run.ts
 *
 * ⛔ Mot PROD-databasen: `node scripts/with-prod-db.mjs npx tsx scripts/ses-suppression-sync-run.ts`.
 * Gräv aldrig fram hemligheten i skalet — se CLAUDE.md.
 */
import * as fs from "fs";
import * as path from "path";

// Ladda .env manuellt (tsx auto-laddar inte, och vi undviker dotenv-beroende)
const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.+?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

import { prisma } from "../src/lib/db";
import { exitJob } from "../src/lib/job-exit";
import { runSesSuppressionSync } from "../src/jobs/ses-suppression-sync";

runSesSuppressionSync()
  .catch((e) => {
    console.error("Misslyckades:", e);
    process.exit(1);
  })
  .finally(() => void exitJob());
