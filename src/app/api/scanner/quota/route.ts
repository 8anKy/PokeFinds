/**
 * GET /api/scanner/quota — skanningskvoten för den som skannar (badge).
 * Inloggad: månadens kvot (slås ihop med enhetens månad när appen skickar
 * enhets-id). Gäst i appen: 10 livstid per enhet. Se src/lib/guest-device.ts.
 */
import { apiError, jsonOk } from "@/lib/api";
import { previewAllowedFor } from "@/lib/feature-preview";
import { effectivePlanTier, isPro } from "@/lib/plan";
import { resolveScanActor } from "@/lib/scan-actor";
import { engineModeFor, wakeEngine } from "@/lib/scanner-engine-shadow";
import { getScannerQuota } from "@/services/scanner";
import { getGuestQuota, linkDeviceToUser } from "@/services/scanner/guest-device";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const actor = await resolveScanActor(req);
    if (actor.kind === "guest") {
      const { remaining, limit } = await getGuestQuota(actor.deviceId, actor.ip);
      // Gästen har ingen roll: nya skannern når hen först när den är släppt för alla (FEATURE_SCANNER_V2_PUBLIC).
      return jsonOk({
        remaining,
        limit,
        isPremium: false,
        guest: true,
        counter: false,
        v2: previewAllowedFor("SCANNER_V2", null),
        // Samla utan konto: gästens kort sparas på telefonen (lib/guest-collection.ts).
        collect: previewAllowedFor("SAMLING_V2", null),
      });
    }
    const { user, deviceId } = actor;
    // Kvoten hämtas när skannern ÖPPNAS — väck motorn nu (den sover mellan passen) så att första
    // kortet inte väntar på kallstarten. Bara i motorläge; fire-and-forget.
    if (engineModeFor(user.role)) wakeEngine();
    // Enheten länkas till kontot redan här: den som skapade konto efter tio
    // gästskanningar ska se den sammanslagna kvoten direkt, inte efter nästa scan.
    if (deviceId) await linkDeviceToUser(deviceId, user.id, actor.ip);
    const { remaining, limit } = await getScannerQuota(
      user.id,
      effectivePlanTier(user),
      user.role,
      deviceId
    );
    // `counter`: räknaren i skannerremsan + nudgen (förhandsvisning, feature-preview.ts).
    return jsonOk({
      remaining,
      limit,
      isPremium: isPro(user),
      guest: false,
      counter: previewAllowedFor("SCAN_COUNTER", user),
      // Skannerns nya utseende — bara ägaren (admin) tills `FEATURE_SCANNER_V2_PUBLIC=1`.
      v2: previewAllowedFor("SCANNER_V2", user),
      // Nya säljflödet — bara ägaren (admin) tills `FEATURE_SELL_FLOW_PUBLIC=1`. Skapar riktiga annonser.
      sellFlow: previewAllowedFor("SELL_FLOW", user),
    });
  } catch (e) {
    return apiError(e);
  }
}
