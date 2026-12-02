/**
 * Vilka rutter som är UNDERSIDOR i appen — sidor man går IN i från en flik och
 * TILLBAKA från med appens gemensamma bakåtcirkel (`BackCircle`).
 *
 * På mobil byter en undersida chrome: logotyphuvudet (`SiteHeader`) döljs och
 * sidans eget `SubpageHeader` (cirkel + titel) tar över raden under statusfältet.
 * Flikarnas rotsidor (Utforska, Portfölj, Skanna, Forum, Mer) behåller logotypen.
 * Desktop påverkas aldrig — där finns sidomenyn/toppnavigeringen och ingen cirkel.
 *
 * ⛔ EN lista, inte en flagga per sida: `SiteHeaderGate` läser den för att dölja
 * huvudet, och en sida som renderar `SubpageHeader` utan att stå här får DUBBEL
 * chrome på mobil (logotyp + cirkelrad). Vaktat av tests/unit/subpage-routes.test.ts.
 *
 * Sökvägarna är UTAN locale-prefix (`usePathname` från `@/i18n/navigation`).
 */
const EXACT = new Set([
  "/bevakningar",
  "/installningar",
  "/gradera",
  "/admin",
  "/priser",
  "/kontakt",
  "/meddelanden",
  "/forum/sparade",
  "/forum/ny",
  "/samling/importera",
  "/mer/utmarkelser",
  "/mer/bjud-in",
  "/mer/om",
  "/mer/kontakt",
  "/mer/prenumeration",
  "/giveaway",
]);

// "/admin/" — alla adminvyer bär mobilraden via admin/layout.tsx (2026-09-17).
const PREFIXES = ["/admin/", "/forum/g/", "/forum/t/", "/profil/", "/installningar/", "/meddelanden/", "/produkter/", "/sets/", "/samling/set/", "/evenemang/", "/nyheter/"];

export function isSubpageRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  // Trailing slash och query ska inte spela roll.
  const p = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  if (EXACT.has(p)) return true;
  return PREFIXES.some((prefix) => p.startsWith(prefix) && p.length > prefix.length);
}

/**
 * Flikrötter som ritar sin EGEN översta rad på mobil och därför inte har något
 * logotyphuvud där: Community (egen mobilrad) och Utforska (ägarbeslut 2026-11-27,
 * byggt 2026-12-01: "just a long search bar" — sökfältet är sidans överkant; nyheter
 * och inloggning nås via Mer) och Mer (M-E, ägarbeslut 2026-12-02: namnet ÄR rubriken).
 * De är INTE undersidor: ingen bakåtcirkel, ingen
 * `SubpageHeader`. Desktop påverkas aldrig.
 */
const OWN_MOBILE_TOP = new Set(["/forum", "/produkter", "/mer"]);

/** Ska `SiteHeader` döljas på mobil för den här rutten? (`SiteHeaderGate`) */
export function hidesMobileSiteHeader(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  return OWN_MOBILE_TOP.has(p) || isSubpageRoute(p);
}
