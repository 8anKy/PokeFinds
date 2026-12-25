import { NextResponse } from "next/server";
import { ctImageSourceUrl, isValidCtImageFile } from "@/lib/ct-image";
import { overIpLimit } from "@/lib/public-limit";

export const runtime = "nodejs";
// Samma cachemodell som /api/cm-image: kort route-cache (ett negativt svar självläker inom
// en timme), den riktiga cachningen är svarets `immutable`-header i webbläsare och edge.
export const revalidate = 3600;

/**
 * Bilder CardTrader svarat 404 på, i tio minuter: ett påhittat filnamn ska inte kosta dem ett anrop varje
 * gång. ⛔ Bara äkta 404 — en timeout eller ett 5xx är "vet inte" och hade gjort kortet bildlöst.
 * Taket finns för att nycklarna kommer ur URL:en (samma skäl och tal som i /api/cm-image).
 */
const MISS_TTL_MS = 10 * 60_000;
const MAX_MISSES = 5000;
const missUntil = new Map<string, number>();

function rememberMiss(key: string): void {
  missUntil.delete(key); // återinsättning flyttar nyckeln sist = nyast
  missUntil.set(key, Date.now() + MISS_TTL_MS);
  if (missUntil.size > MAX_MISSES) {
    const oldest = missUntil.keys().next().value;
    if (oldest !== undefined) missUntil.delete(oldest);
  }
}

/** Hämtningar per adress och minut. En stor setsida drar hundratals bilder, och flera delar mobiladress. */
const FETCH_LIMIT = 600;

/**
 * KORTBILDER FÖR KORT SOM BARA FINNS PÅ CARDMARKET (2026-10-15).
 *
 * Cardmarkets singelbilder ligger under en sökväg med expansionskod som deras gratiskatalog
 * inte ger oss, så /api/cm-image/{id} hittar dem inte (6 716 kort stod bildlösa). CardTraders
 * katalog — redan identitetskällan för de korten — har en bild per blueprint. Vi
 * proxyar den i stället för att länka direkt: EN hämtning per bild hamnar på deras server,
 * resten serveras ur cachen, och de kan inte se våra besökare.
 *
 * ⛔ Ingen öppen proxy: värden är fast (www.cardtrader.com/uploads/blueprints/image/), id:t
 * är siffror och filnamnet valideras (`isValidCtImageFile`) — inga snedstreck, inga punkter
 * utöver filändelsen. IP-taket finns för att varje nytt filnamn blir en hämtning hos CardTrader:
 * spärrar de vår adress blir alla de här korten bildlösa.
 */
export async function GET(req: Request, props: { params: Promise<{ blueprintId: string }> }) {
  const params = await props.params;
  const id = params.blueprintId;
  const file = new URL(req.url).searchParams.get("f") ?? "";
  if (!/^\d{1,9}$/.test(id) || !isValidCtImageFile(file)) return new NextResponse("bad request", { status: 400 });
  const missKey = `${id}/${file}`;
  if ((missUntil.get(missKey) ?? 0) > Date.now()) return noImage();
  // ⛔ Ett 429 får varken cachas eller bokföras som miss — då hade bilden saknats för alla.
  if (await overIpLimit(req, "ct-image", FETCH_LIMIT)) {
    return new NextResponse("rate limited", { status: 429, headers: { "cache-control": "no-store" } });
  }
  try {
    const res = await fetch(ctImageSourceUrl(Number(id), file), {
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 3600 }, // Next 16 cachar inget av sig självt
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 404) rememberMiss(missKey);
      return noImage();
    }
    const body = await res.arrayBuffer();
    return new NextResponse(body, {
      status: 200,
      headers: {
        "content-type": file.toLowerCase().endsWith(".png") ? "image/png" : file.toLowerCase().endsWith(".webp") ? "image/webp" : "image/jpeg",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return noImage();
  }
}

function noImage(): NextResponse {
  return new NextResponse("no image", { status: 404, headers: { "cache-control": "no-store" } });
}
