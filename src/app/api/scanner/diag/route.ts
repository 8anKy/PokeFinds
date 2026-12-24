/**
 * POST /api/scanner/diag — en LOGGRAD om kamerans läge i skannern, ingen databas.
 *
 * Finns för ett fel som inte går att se härifrån: efter att telefonen låsts och appen öppnats igen ligger
 * kamerabilden som en liten ruta i en svart skärm (ägaren 2026-11-13 och 2026-11-28, iOS-appen). Klienten
 * skickar videons och spårets mått när appen kommer tillbaka, så nästa försök kan läsas i Railways logg
 * ("[scan-diag]"). Inga personuppgifter: bara tal och korta lägesord.
 */
import { z } from "zod";
import { apiError, jsonOk } from "@/lib/api";
import { ServiceError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { guestIpLimit, resolveScanActorKey } from "@/lib/scan-actor";

export const dynamic = "force-dynamic";

const num = z.number().finite().min(-1).max(100000).optional();
const schema = z.object({
  r: z.string().max(24),
  vw: num, vh: num, cw: num, ch: num, iw: num, ih: num, vvw: num, vvh: num, sw: num, sh: num, dpr: num,
  muted: z.boolean().optional(),
  rs: z.string().max(12).optional(),
  ready: num,
  paused: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const key = await resolveScanActorKey(req);
    const { ok } = await rateLimit(`scanner-diag:${key}`, 40, 60 * 1000);
    if (!ok) throw new ServiceError(429, "För många förfrågningar.");
    await guestIpLimit(req, key, "scanner-diag", 60);
    const d = schema.parse(await req.json());
    console.log(
      `[scan-diag] r=${d.r} video=${d.vw ?? "-"}x${d.vh ?? "-"} box=${d.cw ?? "-"}x${d.ch ?? "-"} win=${d.iw ?? "-"}x${d.ih ?? "-"} ` +
        `vv=${d.vvw ?? "-"}x${d.vvh ?? "-"} track=${d.sw ?? "-"}x${d.sh ?? "-"} dpr=${d.dpr ?? "-"} muted=${d.muted ?? "-"} rs=${d.rs ?? "-"} ` +
        `ready=${d.ready ?? "-"} paused=${d.paused ?? "-"}`
    );
    return jsonOk({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
