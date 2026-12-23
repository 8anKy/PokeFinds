/**
 * POST /api/cron/ses-check — provar Amazon SES med RAILWAYS nyckel (src/lib/ses-check.ts).
 *
 * Startas bara för hand via .github/workflows/ses-test.yml. Rör aldrig databasen (ingen Neon-väckning)
 * och skickar bara till vår egen adress och Amazons simulator.
 * Skyddas av x-cron-secret = CRON_SECRET, som de andra cron-rutterna.
 */
import { type NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { runSesCheck } from "@/lib/ses-check";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) return NextResponse.json({ error: "Cron är inte konfigurerat." }, { status: 503 });
    if (req.headers.get("x-cron-secret") !== secret) {
      return NextResponse.json({ error: "Ogiltig cron-hemlighet." }, { status: 401 });
    }
    const result = await runSesCheck("Railway");
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return apiError(error);
  }
}
