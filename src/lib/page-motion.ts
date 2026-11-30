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

/**
 * Ritar SIDAN UNDER: underlägget (en fixed, klippt, viewport-stor yta med en frånkopplad
 * kopia av förra vyn) och nedtoningen över det. Delas av ui/swipe-back, produktvyn och
 * skannern så att alla tre rör sig likadant. `durationMs: null` = följ fingret, ingen övergång.
 */
export function paintUnderlay(
  underlay: HTMLElement | null,
  dim: HTMLElement | null,
  progress: number,
  durationMs: number | null
) {
  if (underlay) {
    underlay.style.transition = durationMs == null ? "none" : pageMotionTransition("transform", durationMs);
    underlay.style.transform = `translate3d(${underlayShiftPercent(progress)}%, 0, 0)`;
  }
  if (dim) {
    dim.style.transition = durationMs == null ? "none" : pageMotionTransition("opacity", durationMs);
    dim.style.opacity = String(underlayDimOpacity(progress));
  }
}

/**
 * Kopian tappar sina rullägen när den kopieras och varje gång den varit `display: none`.
 * `cloneSwipeShell` skriver läget som attribut; här sätts det tillbaka på den utlagda kopian.
 */
export function restoreUnderlayScroll(underlay: HTMLElement | null) {
  underlay?.querySelectorAll<HTMLElement>("[data-swipe-scroll-top], [data-swipe-scroll-left]").forEach((node) => {
    node.scrollTop = Number(node.dataset.swipeScrollTop) || 0;
    node.scrollLeft = Number(node.dataset.swipeScrollLeft) || 0;
  });
}

export function showUnderlay(underlay: HTMLElement | null, dim: HTMLElement | null) {
  if (underlay) {
    underlay.style.display = "block";
    underlay.style.willChange = "transform";
    restoreUnderlayScroll(underlay);
  }
  if (dim) {
    dim.style.display = "block";
    // Eget lager: nedtoningen ändras varje bildruta under svepet och ska aldrig ritas om.
    dim.style.willChange = "opacity";
  }
}

/**
 * Den rundade framkanten på vyn som dras. ⛔ SAMMA radie på alla fyra hörn: en klippning
 * med olika hörn kräver en mask som räknas om för varje bildruta i iOS WebView, en jämn
 * radie klipps direkt av grafikkortet. Högerhörnen ligger utanför skärmen efter 20 px.
 */
export function roundLeadingEdge(el: HTMLElement) {
  el.style.borderRadius = "20px";
  el.style.overflow = "hidden";
  el.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.22)";
}

export function resetLeadingEdge(el: HTMLElement) {
  el.style.borderRadius = "";
  el.style.overflow = "";
  el.style.boxShadow = "";
}

export function hideUnderlayLayers(underlay: HTMLElement | null, dim: HTMLElement | null) {
  if (underlay) {
    underlay.style.display = "none";
    underlay.style.transition = "none";
    underlay.style.transform = "";
    underlay.style.willChange = "";
  }
  if (dim) {
    dim.style.display = "none";
    dim.style.transition = "none";
    dim.style.opacity = "0";
    dim.style.willChange = "";
  }
}
