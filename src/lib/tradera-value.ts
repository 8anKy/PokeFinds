/**
 * SAMLINGENS VÄRDEKÄLLA (ägarbeslut 2026-12-05): Pro kan se hela samlingen — totalen, varje
 * post, vinsten, procenten och grafen — i Tradera-värde i stället för Cardmarket.
 *
 *  - Tradera-värde = medianen av vad varan SÅLT för på Tradera de senaste 90 dygnen
 *    (`Product.settledTraderaOre`, fryst nattligen av settle-collection-values).
 *  - En post utan Tradera-affärer BEHÅLLER sitt Cardmarket-värde och märks så — totalen ska
 *    aldrig falla bara för att Tradera saknar data (ägarens val).
 *  - Grafen i Tradera-läget börjar den natt de första Tradera-punkterna skrevs; ingen
 *    bakåtdiktad historik.
 *  - Gratiskontot ser Cardmarket; växeln öppnar Pro-arket.
 */
export type ValueSource = "cardmarket" | "tradera";

export const TRADERA_VALUE_WINDOW_DAYS = 90;

/** Kakan som bär valet (läses av samlingssidan på servern). Bara ett val, ingen användardata. */
export const VALUE_SOURCE_COOKIE = "scoutr_value_source";

export function parseValueSource(v: string | null | undefined): ValueSource {
  return v === "tradera" ? "tradera" : "cardmarket";
}

/** Värdekällan som faktiskt gäller: Tradera bara för Pro. */
export function effectiveValueSource(requested: ValueSource, isPro: boolean): ValueSource {
  return requested === "tradera" && isPro ? "tradera" : "cardmarket";
}

/** Under så många affärer måste medianen ligga nära Cardmarket för att räknas. */
export const TRADERA_MIN_SALES_TRUSTED = 3;
/** Hur långt från Cardmarket (gånger, åt båda håll) en median på få affärer får ligga. */
export const TRADERA_FEW_SALES_MAX_RATIO = 3;

/**
 * Ren dom: duger Tradera-medianen som postens värde? MÄTT på prod 2026-12-05 (4 486 ägda
 * produkter med både Tradera-median och Cardmarket-värde): 46 % låg mer än 3× ifrån.
 *  - Billiga kort ligger HÖGT på Tradera (ett kort för 0,22 kr hos Cardmarket säljs inte för
 *    22 öre på Tradera) — det är Traderas riktiga golv, och med ≥ 3 affärer litar vi på det.
 *  - 1–2 affärer långt ifrån Cardmarket var nästan alltid en felmatchad affär (Rayquaza C LV.X:
 *    649 kr mot 10 621 kr på EN affär) ⇒ posten behåller Cardmarket, märkt.
 * Utan Cardmarket-värde att jämföra med krävs ≥ 3 affärer.
 */
export function acceptTraderaValue(medianOre: number, sales: number, cardmarketOre: number | null): boolean {
  if (!(medianOre > 0)) return false;
  if (sales >= TRADERA_MIN_SALES_TRUSTED) return true;
  if (cardmarketOre == null || cardmarketOre <= 0) return false;
  const r = medianOre / cardmarketOre;
  return r <= TRADERA_FEW_SALES_MAX_RATIO && r >= 1 / TRADERA_FEW_SALES_MAX_RATIO;
}
