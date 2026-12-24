/**
 * IP-TAK FÖR PUBLIKA LÄSVÄGAR (2026-12-24). Katalogsöket, setlistorna och forumflödet hade inget tak alls:
 * en enda maskin med ett nytt sökord per anrop höll Neon vaken och fyllde cachevolymen med nya filer.
 *
 * Varje rutt har en EGEN hink, så att den som bläddrar mycket i katalogen inte tömmer kvoten för söket.
 * ⛔ Håll talen långt över vad någon gör för hand: mobiloperatörer lägger många kunder bakom samma adress,
 * och den oändliga listan på Utforska stannar vid första felet.
 */
import type { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { clientIp } from "@/lib/client-ip";
import { ServiceError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";

/** Adresser inne i Railways nät (och lokalt). 100.64.0.0/10 är värdens interna proxyhopp. */
const INTERNAL_IP =
  /^(?:::ffff:)?(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|^::1$|^f[cd][0-9a-f]{2}:|^fe80:/i;

/**
 * Adressen att räkna på, eller null när vi inte vet vem det är. "anon" (clientIp hittade ingen adress) och
 * proxyns egen adress delas av ALLA besökare — ett tak på dem hade stängt sajten för alla samtidigt.
 */
export function limitableIp(req: Pick<Request, "headers">): string | null {
  const ip = clientIp(req as Request);
  return ip === "anon" || INTERNAL_IP.test(ip) ? null : ip;
}

/** true = adressen har gjort fler än `perMinute` anrop i hinken den här minuten. */
export async function overIpLimit(
  req: Pick<Request, "headers">,
  bucket: string,
  perMinute: number
): Promise<boolean> {
  const ip = limitableIp(req);
  if (!ip) return false;
  const { ok } = await rateLimit(`${bucket}-ip:${ip}`, perMinute, 60_000);
  return !ok;
}

/**
 * Först i en publik GET-rutt: `const limited = await publicLimit(…); if (limited) return limited;`
 * ⛔ Svaret är `no-store`. Railways edge nycklar på URL:en, så ett cachat 429 hade gått ut till alla.
 */
export async function publicLimit(req: Request, bucket: string, perMinute: number): Promise<NextResponse | null> {
  if (!(await overIpLimit(req, bucket, perMinute))) return null;
  const res = await apiError(new ServiceError(429, "För många förfrågningar — vänta en stund."));
  res.headers.set("Cache-Control", "no-store");
  return res;
}
