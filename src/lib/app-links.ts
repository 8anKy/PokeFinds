/**
 * UNIVERSAL LINKS / APP LINKS — vilken sida i appen en scoutr.se-länk ska öppna.
 *
 * När appen är installerad öppnar telefonen en scoutr.se-länk (mejlknappar, Discord,
 * delade länkar) i APPEN i stället för i webbläsaren: iOS via
 * `public/.well-known/apple-app-site-association` + entitlementen
 * `com.apple.developer.associated-domains`, Android via `assetlinks.json` + ett
 * `autoVerify`-intent-filter. Appen får då bara en URL (Capacitor-händelsen
 * `appUrlOpen`) — den här funktionen avgör vart WebView:en ska navigera.
 *
 * Ren och testad (`tests/unit/app-links.test.ts`).
 * ⛔ `/api/*` hör aldrig hemma i appen (OAuth-callbacks, webhooks, JSON) — samma
 *    undantag som AASA-filen. Andra värdar ⇒ null (aldrig en öppen omdirigering).
 */
// Gamla foilio.se-länkar (mejl, Discord, delningar före namnbytet 2026-10) öppnar också appen.
const APP_HOSTS = new Set(["scoutr.se", "www.scoutr.se", "foilio.se", "www.foilio.se"]);

export function appLinkPath(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !APP_HOSTS.has(u.hostname)) return null;
  if (u.pathname === "/api" || u.pathname.startsWith("/api/")) return null;
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  // "https://scoutr.se//annan.sida": vägen "//annan.sida" läses av webbläsaren som en NY VÄRD.
  if (path.startsWith("//") || path.includes("\\")) return null;
  // Capacitors inbyggda proxy (Android ≤ 8.4.2, GHSA-rvm3-566m-v7fv): `/_capacitor_http_interceptor_?u=…`
  // hämtar VILKEN sida som helst och visar den som scoutr.se inne i appen. Var som helst i vägen —
  // `/sv/_capacitor_…` skickas vidare till den nakna formen.
  if (path.toLowerCase().includes("_capacitor_")) return null;
  return `${u.pathname}${u.search}${u.hash}`;
}
