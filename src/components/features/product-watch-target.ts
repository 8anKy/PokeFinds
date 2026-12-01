/**
 * Bevaka-arkets målpris (2026-12-01) — rena funktioner, testade i
 * `tests/unit/product-watch-target.test.ts`.
 *
 * Arket har fem val: "Varje prisfall" (inget målpris — prisfall-läget i
 * `lib/price-alert-rule.ts`), tre procentval och "Eget pris". Procentvalen är
 * BARA ett sätt att fylla i samma `targetPrice` som arket alltid sparat: servern
 * känner inga procent, den får ett pris i öre.
 */
import { headlineCandidates } from "@/lib/offer-source";
import { isDirectOfferUrl } from "@/lib/marketplace-urls";

/** Procentvalen i arket, i den ordning de visas. */
export const WATCH_PERCENTS = [5, 10, 20] as const;
export type WatchPercent = (typeof WATCH_PERCENTS)[number];

/** Vilket av arkets val som gäller. */
export type WatchPick = "every" | WatchPercent | "own";

/**
 * Målpriset för "−N %": N procent under dagens pris, avrundat till HELA KRONOR.
 * `null` när valet inte går att erbjuda: inget pris, eller ett avrundat mål som
 * inte hamnar under dagens pris (−5 % av 5 kr är 5 kr — ett mål på dagens pris
 * hade larmat direkt).
 */
export function percentTargetOre(nowOre: number | null | undefined, percent: number): number | null {
  if (typeof nowOre !== "number" || !Number.isFinite(nowOre) || nowOre <= 0) return null;
  const target = Math.round((nowOre * (100 - percent)) / 10_000) * 100;
  return target > 0 && target < nowOre ? target : null;
}

/**
 * Vilket val ett sparat målpris ska visas som: ett procentval när det är exakt
 * det valets pris i dag, annars "Eget pris". Inget målpris = "Varje prisfall".
 */
export function pickForTarget(targetOre: number | null | undefined, nowOre: number | null | undefined): WatchPick {
  if (targetOre == null) return "every";
  for (const p of WATCH_PERCENTS) {
    if (percentTargetOre(nowOre, p) === targetOre) return p;
  }
  return "own";
}

/**
 * "Eget pris"-fältets text → öre. Tomt fält = inget målpris (`null`), ogiltigt
 * (inte ett tal, eller inte över 0 kr — 0 kr är inget pris) = `"invalid"`.
 */
export function parseOwnTargetOre(text: string): number | null | "invalid" {
  const trimmed = text.replace(/\s/g, "");
  if (!trimmed) return null;
  const kr = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(kr) || kr <= 0) return "invalid";
  const ore = Math.round(kr * 100);
  return ore > 0 ? ore : "invalid";
}

interface PricedOffer {
  price: number | null;
  stockStatus: string;
  url: string;
}

/**
 * Produktsidans rubrikpris ur butiksraderna — samma urval som `lowestOfferSource`
 * (lib/offer-source.ts): direkta länkar, en Tradera-annons slår aldrig ett
 * Cardmarket-pris, i lager före slutsålt, därefter lägst.
 */
export function headlinePriceOre(offers: PricedOffer[]): number | null {
  const priced = headlineCandidates(offers).filter(
    (o): o is PricedOffer & { price: number } => o.price != null && o.price > 0 && isDirectOfferUrl(o.url)
  );
  const inStock = priced.filter((o) => o.stockStatus === "IN_STOCK");
  const pool = inStock.length > 0 ? inStock : priced;
  if (pool.length === 0) return null;
  return pool.reduce((min, o) => (o.price < min ? o.price : min), pool[0].price);
}
