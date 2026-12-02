"use client";

import { useEffect } from "react";
import { isSwipeBackDestination, normalizeSwipePathname } from "@/lib/swipe-back-routes";
import { hasSwipeNavigation } from "@/lib/swipe-navigation";

interface RouteSwipeSnapshot {
  destination: string;
  shell: HTMLElement;
  /** Skalets faktiska viewport-läge när länken trycktes. */
  top: number;
  /** Skannerns egen underlay använder fortfarande dokumentets scroll-läge. */
  scrollY: number;
  /** När kopian togs (performance.now) — samma tryck kopierar inte sidan två gånger. */
  at: number;
}

const SNAPSHOT_KEY = "__foilioRouteSwipeSnapshot";
type SwipeWindow = Window & { [SNAPSHOT_KEY]?: RouteSwipeSnapshot };

function swipeDestination(target: EventTarget | null): string | null {
  const anchor = target instanceof Element ? target.closest("a[href]") : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;

  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  const pathname = normalizeSwipePathname(url.pathname);
  return isSwipeBackDestination(pathname) ? pathname : null;
}

/** Så långt utanför skärmen räknas innehåll fortfarande som synligt (avrundning, studs). */
const PRUNE_MARGIN_PX = 120;

/** Tom platshållare med exakt samma yta som originalet, så allt runtomkring ligger kvar. */
function spacerFor(el: HTMLElement, rect: DOMRect): HTMLElement {
  const spacer = el.cloneNode(false) as HTMLElement;
  spacer.style.boxSizing = "border-box";
  spacer.style.width = `${rect.width}px`;
  spacer.style.height = `${rect.height}px`;
  spacer.style.minWidth = "0";
  spacer.style.minHeight = "0";
  spacer.style.maxWidth = "none";
  spacer.style.maxHeight = "none";
  spacer.style.flex = "0 0 auto";
  spacer.style.overflow = "hidden";
  return spacer;
}

function cloneChildren(el: Element, viewportHeight: number): Element {
  const copy = el.cloneNode(false) as Element;
  // En kopia tappar sina rullägen — de skrivs som attribut och sätts tillbaka när kopian
  // lagts ut (`restoreUnderlayScroll`). Utan det visade sidan under alltid sin topp.
  if (el.scrollTop > 0) copy.setAttribute("data-swipe-scroll-top", String(el.scrollTop));
  if (el.scrollLeft > 0) copy.setAttribute("data-swipe-scroll-left", String(el.scrollLeft));
  // ⛔ Bara barn i ett RUTNÄT eller en FLEX-rad får bytas mot en tom yta. I vanligt blockflöde
  // "faller" ett barns marginaler igenom sin förälder (sidhuvudets `-mt-6 mb-4`), och en tom
  // yta med samma höjd flyttar då allt under sig — mätt: 8 px fel på varje rullad setsida.
  // Rutnäts- och flexbarn är egna formateringssammanhang: ytan + egna marginaler säger allt.
  const display = getComputedStyle(el).display;
  const prunable = display.includes("flex") || display.includes("grid");
  el.childNodes.forEach((child) => {
    copy.appendChild(
      child.nodeType === Node.ELEMENT_NODE
        ? cloneVisible(child as Element, viewportHeight, prunable)
        : child.cloneNode(true)
    );
  });
  return copy;
}

/**
 * BARA DET SOM SYNS KOPIERAS (2026-11-30). Kopian är en stillbild bakom vyn som glider in och
 * rullas aldrig — men förut togs HELA sidan med: tusentals element som ska kopieras, läggas ut
 * och ritas i samma ögonblick som man trycker. Kort och rader ovanför och nedanför skärmen
 * ersätts därför av en tom yta i samma storlek.
 *
 * ⛔ Domen tas på VARJE element, aldrig på föräldern: en helsidesvy (`position: fixed`) ligger i
 * en förälder utan egen höjd, och en rullyta har barn långt utanför sin egen ruta.
 * Prov mot riktiga sidor, bildpunkt för bildpunkt: `work/autoscan/clone-fidelity.mjs`.
 */
function cloneVisible(el: Element, viewportHeight: number, prunable: boolean): Node {
  if (el.childElementCount === 0 || el instanceof SVGElement) return el.cloneNode(true);
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    // Ingen egen yta: antingen dolt (barnen behövs inte) eller en hållare vars barn ligger
    // någon annanstans på skärmen (`display: contents`, fixed/absolut placerade barn).
    return getComputedStyle(el).display === "none" ? el.cloneNode(false) : cloneChildren(el, viewportHeight);
  }
  const outside = rect.bottom < -PRUNE_MARGIN_PX || rect.top > viewportHeight + PRUNE_MARGIN_PX;
  if (outside && prunable && el instanceof HTMLElement) return spacerFor(el, rect);
  return cloneChildren(el, viewportHeight);
}

/**
 * Lägger kopian i underlägget på samma plats som originalet låg på skärmen.
 * ⛔ Placeras med `top`, ALDRIG med transform: en transform gör hållaren till behållare för
 * kopians `position: fixed`-ytor (helsidesvyerna), som då fick hållarens höjd i stället för
 * skärmens och hamnade fel. Utan transform mäts de mot underlägget, som är skärmstort.
 */
export function mountShellCopy(underlay: HTMLElement, shell: Node, top: number) {
  const holder = document.createElement("div");
  holder.style.position = "absolute";
  holder.style.left = "0";
  holder.style.right = "0";
  holder.style.top = `${top}px`;
  holder.appendChild(shell);
  underlay.appendChild(holder);
}

/**
 * En frånkopplad kopia av det synliga skalet + var det låg på skärmen. Används av
 * SwipeBack-rutterna (via `captureRouteSwipeSnapshot`) och av produktvyn, som inte är
 * en rutt men också glider in över sidan man stod på.
 *
 * ⛔ Kopian är BARA en visuell bakgrund. Den kopplas loss från React och gör därför
 * inga nya API-/DB-anrop, startar inga effekter och får aldrig vara interaktiv. En
 * iframe eller dold andra render hade dubblat sidans läsningar och kunnat väcka Neon.
 */
export function cloneSwipeShell(): { shell: HTMLElement; top: number } | null {
  const shell = document.querySelector<HTMLElement>("[data-route-swipe-shell]");
  if (!shell) return null;
  const clone = cloneChildren(shell, window.innerHeight) as HTMLElement;
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("data-route-swipe-snapshot", "");
  // Kopian får aldrig ärva en tillfällig inline-transform från skalet: underlägget
  // flyttas självt (parallax), och ett ärvt läge hade lagts ovanpå det.
  clone.style.transform = "";
  clone.style.transition = "";
  clone.style.willChange = "";
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  // En kedja som grupp → tråd eller tråd → profil får inte bädda in den förra
  // bakgrunden igen. Det hade vuxit DOM-kopian för varje navigeringsled.
  clone.querySelectorAll("[data-swipe-back-underlay]").forEach((node) => node.remove());
  // Bilderna ligger redan i minnet: rita dem i första bildrutan i stället för en ruta senare.
  clone.querySelectorAll("img").forEach((img) => {
    img.loading = "eager";
    img.decoding = "sync";
  });
  // ⛔ Mät positionen, inte bara window.scrollY. AppShell, marketing och body:s
  // safe-area-padding börjar på olika höjd; ett eget scroll-avdrag gjorde att den
  // klonade vyn hoppade ned eller lämnade en svart toppremsa.
  // Den tillfälliga flikstudsen (layout/tab-bounce.tsx) rullar SKALET: kopian är ingen rullyta,
  // så den flyttas upp lika mycket och får skalets inre luft (statusfältet) som padding.
  if (shell.scrollTop > 0) {
    clone.style.paddingTop = getComputedStyle(shell).paddingTop;
    clone.removeAttribute("data-swipe-scroll-top");
    return { shell: clone, top: shell.getBoundingClientRect().top - shell.scrollTop };
  }
  return { shell: clone, top: shell.getBoundingClientRect().top };
}

/** Sparar nuvarande skal inför en programmatisk navigering till detaljvyn. */
export function captureRouteSwipeSnapshot(destination: string) {
  const normalizedDestination = normalizeSwipePathname(destination);
  if (!isSwipeBackDestination(normalizedDestination)) return;
  // Ingen kopia = ingen inglidning. Bred skärm byter sida som en webbsida, även med
  // pekskärm (lib/swipe-navigation.ts) — och slipper dessutom klona sidan i onödan.
  if (!hasSwipeNavigation()) return;
  // Ett tryck ger både touchstart och pointerdown: kopiera sidan EN gång, inte två.
  const pending = (window as SwipeWindow)[SNAPSHOT_KEY];
  const now = performance.now();
  if (pending && pending.destination === normalizedDestination && now - pending.at < 500) return;
  const copy = cloneSwipeShell();
  if (!copy) return;
  (window as SwipeWindow)[SNAPSHOT_KEY] = {
    destination: normalizedDestination,
    shell: copy.shell,
    top: copy.top,
    scrollY: window.scrollY,
    at: now,
  };
}

function rememberRoute(target: EventTarget | null) {
  const destination = swipeDestination(target);
  if (destination) captureRouteSwipeSnapshot(destination);
}

/**
 * Sparar den redan målade vyn precis innan en länk öppnar en SwipeBack-rutt.
 * Bara touch-enheter gör arbetet; desktop har ingen kantgest som kan visa den.
 */
export function RouteSwipeSnapshotCapture() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints === 0) return;

    const onPointerDown = (event: PointerEvent) => rememberRoute(event.target);
    // WKWebView levererar touchstart före en del av sina pointer-events när en
    // Link navigerar samma bildruta. Spara därför här också; annars hann ruttbytet
    // ibland före kopian och bakåtsvepet avslöjade bara en svart yta.
    const onTouchStart = (event: TouchEvent) => rememberRoute(event.target);
    const onClick = (event: MouseEvent) => {
      // Tangentbordsaktiverade länkar saknar pointerdown. Vanliga klick fångades
      // redan där, så vi slipper klona en stor sida två gånger.
      if (event.detail === 0) rememberRoute(event.target);
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("touchstart", onTouchStart, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return null;
}

/** Hämtar bakgrunden. Anroparen klonar den så React Strict Modes effektprov är idempotent. */
export function getRouteSwipeSnapshot(pathname: string): RouteSwipeSnapshot | null {
  const pendingSnapshot = (window as SwipeWindow)[SNAPSHOT_KEY];
  if (!pendingSnapshot || pendingSnapshot.destination !== normalizeSwipePathname(pathname)) return null;
  return pendingSnapshot;
}

/**
 * Förbrukar bakgrunden när dess inglidning spelats. ⛔ Utan det låg kopian kvar
 * i fönstret och spelade om inglidningen varje gång pathname blev densamma
 * igen — flödets flikbyte (replaceState /evenemang → /nyheter) "svepte" in
 * Senaste nytt i stället för att tona (2026-09-12). Bara SAMMA objekt tas
 * bort, så en nyare kopia från ett senare tryck aldrig raderas av misstag.
 */
export function consumeRouteSwipeSnapshot(snapshot: RouteSwipeSnapshot) {
  const w = window as SwipeWindow;
  if (w[SNAPSHOT_KEY] === snapshot) delete w[SNAPSHOT_KEY];
}

export function hasPendingRouteSwipeSnapshot(): boolean {
  return Boolean((window as SwipeWindow)[SNAPSHOT_KEY]);
}
