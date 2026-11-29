/**
 * SÄLJFLÖDET (ägarens design 2026-11-29): "Sälj på Tradera" tar med ALLA korten →
 * frågan var för sig / tillsammans / blanda → "Vilka säljs ihop?" (en rad per annons,
 * korten dras mellan raderna) → listan där varje annons får pris, typ, skick, bilder,
 * text och ev. egen frakt → alla läggs upp på en gång.
 *
 * Här bor den RENA delen: vilka kort som hör till vilken annons, och vad som händer när
 * ett kort flyttas. Testad i tests/unit/sell-flow.test.ts. Ritningen bor i
 * components/features/scanner-v2-sell.tsx.
 */

/** En annons = ett eller flera kort (nycklar ur skannerns/samlingens lista). */
export interface SellListing {
  id: string;
  keys: string[];
}

/**
 * Annonsens id följer av VILKA kort den innehåller, inte av ordningen de drogs dit.
 * ⛔ Därför ligger pris, typ och text kvar när man går tillbaka, grupperar om och
 * hamnar på samma grupp igen (ägaren: bakåt ska inte kosta det man redan ställt in).
 */
export function listingId(keys: readonly string[]): string {
  if (keys.length === 1) return keys[0];
  return `g:${[...keys].sort().join("+")}`;
}

export function listingsFromGroups(groups: readonly (readonly string[])[]): SellListing[] {
  return groups.filter((g) => g.length > 0).map((g) => ({ id: listingId(g), keys: [...g] }));
}

/** Varje kort i sin egen annons — läget "Var för sig" och startläget för "Blanda". */
export function separateGroups(keys: readonly string[]): string[][] {
  return keys.map((k) => [k]);
}

/**
 * Flyttar ett kort. `target` = index på annonsen det ska till, eller `"own"` = egen
 * annons direkt efter den det låg i. Tomma annonser försvinner.
 * ⛔ Ett kort som redan ligger ensamt blir inte "egen annons" en gång till, och ett
 * kort släppt på sin egen annons flyttas inte — listan ska inte hoppa av ett missat drag.
 */
export function moveCard(
  groups: readonly (readonly string[])[],
  key: string,
  target: number | "own"
): string[][] {
  const next = groups.map((g) => [...g]);
  const from = next.findIndex((g) => g.includes(key));
  if (from < 0) return next;
  if (target === "own") {
    if (next[from].length < 2) return next;
    next[from] = next[from].filter((k) => k !== key);
    next.splice(from + 1, 0, [key]);
    return next;
  }
  if (target === from || target < 0 || target >= next.length) return next;
  next[from] = next[from].filter((k) => k !== key);
  next[target].push(key);
  return next.filter((g) => g.length > 0);
}

/** Dela upp en grupp igen: korten blir egna annonser på gruppens plats. */
export function splitGroup(groups: readonly (readonly string[])[], index: number): string[][] {
  const out: string[][] = [];
  groups.forEach((g, i) => {
    if (i === index) out.push(...g.map((k) => [k]));
    else out.push([...g]);
  });
  return out;
}

/**
 * Marknadsvärdet för en annons i hela kronor (summan av korten), eller null när
 * INGET kort har ett värde. ⛔ Aldrig 0 kr: ett kort värt 34 öre föreslås till 1 kr.
 */
export function listingValueKr(valuesOre: readonly (number | null)[]): number | null {
  const known = valuesOre.filter((v): v is number => v != null && v > 0);
  if (known.length === 0) return null;
  return Math.max(1, Math.round(known.reduce((a, b) => a + b, 0) / 100));
}

/** Dyrast först — samma ordning som granskningens rutnät. */
export function sortGroupsByValue(
  groups: readonly (readonly string[])[],
  valueOre: (key: string) => number | null
): string[][] {
  const worth = (g: readonly string[]) => g.reduce((a, k) => a + (valueOre(k) ?? 0), 0);
  return groups
    .map((g, i) => ({ g: [...g], i, w: worth(g) }))
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .map((x) => x.g);
}
