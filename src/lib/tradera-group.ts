/**
 * EN ANNONS MED FLERA OLIKA KORT (ägarbeslut 2026-11-29: "sell some cards together
 * and some separate"). Rena hjälpare, testade i tests/unit/tradera-group.test.ts.
 *
 * Skillnaden mot `copies` (2026-10-05): där är alla exemplar SAMMA vara och annonsen
 * heter "4 st · Kortet". Här är varorna olika, så annonsen behöver en egen rubrik och
 * försäljningen måste delas upp per vara när den bokförs.
 */

/** Traderas rubrik är 50 tecken (`createTraderaListing` klipper där). */
export const TRADERA_TITLE_MAX = 50;

/**
 * "5 kort: Wishiwashi ex, Zorua, Growlithe +2". Så många namn som ryms, resten som
 * "+N" — hellre ett ärligt "+2" än ett namn avklippt mitt i ordet.
 */
export function groupListingTitle(names: string[], max = TRADERA_TITLE_MAX, noun: "kort" | "objekt" = "kort"): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  // "objekt" när gruppen har en förseglad produkt i sig (2026-11-30) — en ask är inget kort.
  const head = `${clean.length} ${noun}`;
  if (clean.length === 0) return "Pokémon-kort";
  let shown: string[] = [];
  for (let i = 0; i < clean.length; i++) {
    const next = [...shown, clean[i]];
    const rest = clean.length - next.length;
    const candidate = `${head}: ${next.join(", ")}${rest > 0 ? ` +${rest}` : ""}`;
    if (candidate.length > max) break;
    shown = next;
  }
  if (shown.length === 0) return head.slice(0, max);
  const rest = clean.length - shown.length;
  return `${head}: ${shown.join(", ")}${rest > 0 ? ` +${rest}` : ""}`;
}

/**
 * Delar ETT försäljningsbelopp på annonsens varor efter vikt — marknadsvärdet gånger
 * antalet (ägarbeslut 2026-11-29: "each card gets its share of the market value").
 *
 * ⛔ Summan av delarna är ALLTID exakt beloppet: öresresten efter avrundningen läggs
 * på de tyngsta delarna, aldrig tappad och aldrig påhittad.
 * ⛔ Saknar NÅGON vara ett värde delas beloppet lika per exemplar — en del räknad på
 * ett halvt underlag hade sett exakt ut utan att vara det.
 */
export function splitSaleAmount(
  totalOre: number,
  parts: { valueOre: number | null; count: number }[]
): number[] {
  if (parts.length === 0) return [];
  const total = Math.max(0, Math.round(totalOre));
  const counts = parts.map((p) => Math.max(1, Math.round(p.count)));
  const allValued = parts.every((p) => p.valueOre != null && p.valueOre > 0);
  const weights = parts.map((p, i) => (allValued ? (p.valueOre as number) * counts[i] : counts[i]));
  const sum = weights.reduce((a, b) => a + b, 0);
  const shares = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - shares.reduce((a, b) => a + b, 0);
  // Resten (högst ett öre per del) går till de tyngsta delarna först.
  const order = weights.map((w, i) => [w, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) shares[order[k][1]] += 1;
  return shares;
}
