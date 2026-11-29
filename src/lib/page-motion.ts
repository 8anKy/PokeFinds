/**
 * Gemensam rörelse för vyer som skjuts ovanpå varandra. Kurva och tider bor
 * här så produkt-overlayn och riktiga SwipeBack-rutter inte glider isär igen.
 */
export const PAGE_MOTION_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const PAGE_ENTER_DURATION_MS = 420;

function clampProgress(progress: number): number {
  return Math.max(0, Math.min(1, progress));
}

/**
 * Mer kvarvarande sträcka ger längre landning, men aldrig så lång att ett
 * godkänt halvsvep känns som att vyn har hängt sig. Historikstädningen sker
 * först EFTER att den synliga rörelsen är klar, så den här tiden är bara det
 * användaren faktiskt ser.
 */
export function swipeSettleDuration(progress: number, completing: boolean): number {
  const p = clampProgress(progress);
  const remaining = completing ? 1 - p : p;
  return Math.round(180 + remaining * 160);
}

export function pageMotionTransition(property: "transform" | "opacity", durationMs: number): string {
  return `${property} ${durationMs}ms ${PAGE_MOTION_EASING}`;
}

/**
 * PARALLAX (ägarbeslut 2026-11-29): sidan UNDER en inskjuten vy ligger en fjärdedel
 * åt vänster och är nedtonad; den följer med tillbaka när vyn ovanpå sveps bort.
 *
 * ⛔ Två gånger tidigare flyttades sidan under och togs bort igen, för att WebView
 * fick composita två LÅNGA ytor och starten kändes tung. Nu flyttas bara en
 * viewport-stor, klippt yta (SwipeBack-underlägget), aldrig en hel sida.
 * Sätt `PAGE_UNDERLAY_SHIFT` till 0 för att låta sidan under stå still igen —
 * nedtoningen ligger kvar, den kostar bara en enfärgad yta.
 */
export const PAGE_UNDERLAY_SHIFT = 0.25;
export const PAGE_UNDERLAY_DIM = 0.4;

/**
 * `progress` = hur långt vyn ovanpå har lämnat skärmen: 0 = den täcker allt
 * (sidan under ligger åt vänster och är mörk), 1 = borta (sidan under på plats).
 */
export function underlayShiftPercent(progress: number): number {
  const shift = -PAGE_UNDERLAY_SHIFT * 100 * (1 - clampProgress(progress));
  // -0 ⇒ 0: annars skrivs "translate3d(-0%, …)" i stilen.
  return shift === 0 ? 0 : Math.round(shift * 100) / 100;
}

export function underlayDimOpacity(progress: number): number {
  return Math.round(PAGE_UNDERLAY_DIM * (1 - clampProgress(progress)) * 1000) / 1000;
}
