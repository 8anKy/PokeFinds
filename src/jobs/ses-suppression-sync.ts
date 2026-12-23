/**
 * Speglar Amazon SES spärrlista (hårda studsar + skräppostanmälningar) till `User.emailSuppressedAt`.
 *
 * Amazon slutar själv leverera till en adress på listan. Det här är VÅR halva: vi slutar försöka,
 * vet varför ett konto inte får mejl, och tar bort adresser från Amazons lista när kontot är raderat
 * eller har bytt adress.
 *
 * Natt-steg i scrape-all.yml (Neon är redan vaken där), aldrig en egen cron och ingen publik
 * webhook: listan bär redan svaret, och en dags eftersläpning kostar inget eftersom Amazon spärrar direkt.
 * ⛔ Kan listan inte läsas HEL kastar jobbet utan att skriva — en halv lista hade hävt spärrar som gäller.
 */
import { prisma } from "@/lib/db";
import { deleteSuppressed, listSuppressed, planSuppressionSync, sesConfig } from "@/lib/ses";

export async function runSesSuppressionSync(): Promise<{
  listed: number;
  suppressed: number;
  released: number;
  removed: number;
} | null> {
  const cfg = sesConfig();
  if (!cfg) {
    console.log("[ses-suppression] SES-nycklarna saknas — hoppar över.");
    return null;
  }

  const listed = await listSuppressed(cfg);
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { emailSuppressedAt: { not: null } },
        { email: { in: listed.map((s) => s.email), mode: "insensitive" } },
      ],
    },
    select: { id: true, email: true, emailSuppressedAt: true },
  });
  const plan = planSuppressionSync(listed, users);

  for (const s of plan.suppress) {
    await prisma.user.updateMany({
      where: { id: s.id },
      data: { emailSuppressedAt: s.at, emailSuppressedReason: s.reason },
    });
  }
  if (plan.release.length) {
    await prisma.user.updateMany({
      where: { id: { in: plan.release } },
      data: { emailSuppressedAt: null, emailSuppressedReason: null },
    });
  }
  for (const email of plan.orphans) await deleteSuppressed(email, cfg);

  // ⛔ Bara antal i loggen: repot är publikt, och det är Actions-loggarna också.
  const result = {
    listed: listed.length,
    suppressed: plan.suppress.length,
    released: plan.release.length,
    removed: plan.orphans.length,
  };
  console.log("[ses-suppression]", JSON.stringify(result));
  return result;
}
