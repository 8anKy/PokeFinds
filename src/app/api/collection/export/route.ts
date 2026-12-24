import { apiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { exportCollectionCsv } from "@/services/collection";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    // Hela samlingen läses in i minnet per anrop.
    const { ok } = await rateLimit(`collection-export:${user.id}`, 10, 60 * 60 * 1000);
    if (!ok) throw new ServiceError(429, "För många förfrågningar — vänta en stund.");
    const csv = await exportCollectionCsv(user.id);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="foilio-samling.csv"',
      },
    });
  } catch (e) {
    return apiError(e);
  }
}
