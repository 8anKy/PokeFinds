/**
 * SIDBYTET MED GLID OCH SVEP HÖR TILL TELEFONEN (ägarbeslut 2026-12-01).
 *
 * Förut avgjorde bara "har enheten pekskärm" — så en bred skärm med pekstöd (bärbar med
 * pekskärm, skärm med touch, ritplatta inkopplad: `navigator.maxTouchPoints > 0`) fick
 * telefonens beteende: produkten gled in från höger och sidan under drog sig åt sidan.
 * På en dator läser det som att sajten beter sig konstigt; där ska en länk bara byta sida.
 *
 * Gränsen är samma som layoutens (`lg`, 1024 px): där sidhuvudet visas och menyraden är
 * borta finns ingen glid och inget bakåtsvep. Surfplatta på bredden räknas alltså som dator.
 */
export const WIDE_SCREEN_MIN_PX = 1024;

/** Ren dom, testad: bredden avgör först, sedan pekförmågan. */
export function swipeNavigationAllowed(input: { widthPx: number; coarsePointer: boolean; touchPoints: number }): boolean {
  if (input.widthPx >= WIDE_SCREEN_MIN_PX) return false;
  return input.coarsePointer || input.touchPoints > 0;
}

/** Bred skärm = datorlayouten. Sant även för en bred skärm med pekstöd. */
export function isWideScreen(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(`(min-width: ${WIDE_SCREEN_MIN_PX}px)`).matches;
}

/** Får sidbytet glida och svepas här? Läses vid HÄNDELSEN, aldrig en gång vid montering:
 *  ett fönster kan dras bredare medan sidan är öppen. */
export function hasSwipeNavigation(): boolean {
  if (typeof window === "undefined") return false;
  return swipeNavigationAllowed({
    widthPx: window.innerWidth,
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    touchPoints: navigator.maxTouchPoints ?? 0,
  });
}
