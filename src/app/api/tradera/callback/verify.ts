/**
 * Hör token och säljar-id ihop?
 *
 * Callbacken får båda i URL:en, och en URL kan vem som helst skriva själv. Utan frågan
 * till Tradera räckte ett publikt säljar-id för att få en känd säljares annonser och
 * märket "Tradera-kopplad" på sin egen profil.
 *
 * Samma anrop som sålt-synken (jobs/tradera-sold-sync.ts), men från och med nu — bara
 * statusen spelar roll, inte listan.
 * ⚠️ Vilar på att Tradera nekar ett X-User-Id som inte hör till X-User-Token. Det är
 *    inte prövat med ett riktigt felaktigt par ännu.
 */
const stripQuotes = (v: string) => v.trim().replace(/^["']|["']$/g, "");
const APP_ID = stripQuotes(process.env.TRADERA_APP_ID ?? "");
const APP_KEY = stripQuotes(process.env.TRADERA_APP_KEY ?? "");
const BASE = "https://api.tradera.com";
const TIMEOUT_MS = 8_000;

/** `unavailable` = vi vet inte (nere, timeout, kvot): koppla inte, be användaren försöka igen. */
export type TraderaOwnership = "ok" | "rejected" | "unavailable";

export async function verifyTraderaOwner(userId: string, token: string): Promise<TraderaOwnership> {
  if (!APP_ID || !APP_KEY) {
    console.error("[tradera-callback] TRADERA_APP_ID/KEY saknas — kopplingen kan inte kontrolleras.");
    return "unavailable";
  }
  try {
    const res = await fetch(
      `${BASE}/v4/listings/seller-transactions?minTransactionDate=${encodeURIComponent(new Date().toISOString())}`,
      {
        headers: {
          "X-App-Id": APP_ID,
          "X-App-Key": APP_KEY,
          "X-User-Id": userId,
          "X-User-Token": token,
        },
        cache: "no-store",
        // En omdirigering till en inloggningssida svarar 200 och är inget ja.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }
    );
    if (res.ok) return "ok";
    // ⛔ Bara statusen: tokenen får aldrig hamna i loggen.
    console.error(`[tradera-callback] seller-transactions HTTP ${res.status}`);
    return res.status >= 500 || res.status === 429 ? "unavailable" : "rejected";
  } catch (err) {
    console.error("[tradera-callback] Tradera svarade inte:", err instanceof Error ? err.message : err);
    return "unavailable";
  }
}
