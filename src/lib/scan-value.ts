/**
 * VÄRDET PÅ ETT SKANNAT KORT I SITT SKICK (ägaren 2026-11-28: "when I change the condition of the card it
 * doesn't change the value"). Skannerns träff bär kortets NM-pris; skicket räknas med samma procenttabell som
 * resten av appen (`lib/condition-prices.ts`, ägarbeslut 2026-10-26) — aldrig en egen tabell här.
 *
 * ⛔ Ett graderat kort (bolag + betyg) räknas INTE om på skick: slabben värderas som ograderat NM tills det
 * finns sålda graderade exemplar (samma regel som samlingen, och det som står i kortarket).
 */
import { priceForCondition } from "@/lib/condition-prices";

export function scanValueOre(nmOre: number | null, condition: string, graded: boolean): { ore: number | null; estimated: boolean } {
  if (nmOre == null || !(nmOre > 0)) return { ore: null, estimated: false };
  if (graded) return { ore: nmOre, estimated: false };
  const row = priceForCondition(null, condition, nmOre);
  return { ore: row.ore ?? nmOre, estimated: row.source === "estimate" && row.percent !== 100 };
}
