/**
 * VART EN INLOGGNING FÅR SKICKA VIDARE (2026-12-24).
 *
 * `callbackUrl`/`next` kommer ur adressfältet och kan vara vad som helst. Den gick förut rakt in i
 * `router.push`, så `/logga-in?callbackUrl=javascript:…` körde angriparens kod på scoutr.se efter en
 * riktig inloggning, och `https://…` skickade vidare till en främmande sida.
 *
 * Bara en väg på vår egen värd släpps igenom, tolkad av samma URL-tolk som webbläsaren använder — ett
 * eget mönster missar `/\\värd` och tabbtecken, som webbläsaren läser som `//värd`.
 */
const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "https://scoutr.se";

export function safeNext(raw: string | null | undefined, fallback = "/produkter", base: string = BASE_URL): string {
  if (!raw) return fallback;
  let url: URL;
  let origin: string;
  try {
    origin = new URL(base).origin;
    url = new URL(raw, base);
  } catch {
    return fallback;
  }
  if (url.origin !== origin) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  // "https://scoutr.se//annan.sida" har rätt värd men vägen läses som en ny värd nästa gång.
  // `_capacitor_` = appens inbyggda proxy, se lib/app-links.ts.
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return fallback;
  }
  if (!/^\/(?![/\\])/.test(decoded) || decoded.toLowerCase().includes("_capacitor_")) return fallback;
  return path;
}
