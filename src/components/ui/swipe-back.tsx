"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { EDGE_ZONE_PX, lockAxis, resolveBackSwipe } from "@/lib/swipe-gesture";
import {
  consumeRouteSwipeSnapshot,
  getRouteSwipeSnapshot,
  hasPendingRouteSwipeSnapshot,
} from "@/components/layout/route-swipe-snapshot";
import {
  PAGE_ENTER_DURATION_MS,
  pageMotionTransition,
  swipeSettleDuration,
  underlayDimOpacity,
  underlayShiftPercent,
} from "@/lib/page-motion";

/**
 * SIDAN UNDER (ägarbeslut 2026-11-29: parallax). Underlägget är en fixed, klippt,
 * viewport-stor yta med en frånkopplad kopia av förra vyn. Den ligger en fjärdedel
 * åt vänster och nedtonad medan vyn ovanpå vilar, och följer med tillbaka under
 * svepet. `progress`: 0 = vyn ovanpå täcker allt, 1 = den är borta.
 *
 * ⛔ Flytta BARA underlägget (viewport-stort), aldrig en hel sida — två tidigare
 * försök flyttade långa ytor och gav en tung start i WebView. `will-change` sätts
 * bara medan underlägget syns. Av/på: `PAGE_UNDERLAY_SHIFT` i lib/page-motion.
 */
function paintUnderlay(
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

function showUnderlay(underlay: HTMLElement | null, dim: HTMLElement | null) {
  if (underlay) {
    underlay.style.display = "block";
    underlay.style.willChange = "transform";
  }
  if (dim) dim.style.display = "block";
}

function hideUnderlayLayers(underlay: HTMLElement | null, dim: HTMLElement | null) {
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
  }
}

/**
 * Kant-svep tillbaka för RIKTIGA rutter som ligger "ovanpå" en föregående vy:
 * tråd, grupp, profil, sparade och setdetalj. Samma känsla som produkt-overlayns stäng-svep — sidan
 * följer fingret från vänsterkanten och glider ut när svepet passerar tröskeln
 * (lib/swipe-gesture). Bakåt = webbläsarhistoriken (router.back), utan historik
 * (djuplänk) landar vi på `fallback` — samma regel som BackCircle (ui/back-circle).
 *
 * Bara svep som BÖRJAR i kantzonen (EDGE_ZONE_PX) räknas; övriga vågräta drag
 * tillhör det som ligger under (SwipeTabs, chips-rader, grafer). Ytor som äger
 * kanten själva markeras `data-swipe-ignore`.
 *
 * Touch-events + preventDefault på vågrätt touchmove: i WKWebView tar annars
 * systemets kant-gest svepet (produkt-overlayn lärde oss det). Appen har inte
 * `allowsBackForwardNavigationGestures` på, så det här är den enda bakåt-gesten.
 */
export function SwipeBack({
  fallback,
  children,
  className,
  coverViewport = false,
  viewportInset = "app",
  restLayer = true,
}: {
  fallback: string;
  children: ReactNode;
  className?: string;
  /** Helsidesdetaljer (t.ex. samtal) måste även vila över safe-area + huvud. */
  coverViewport?: boolean;
  /** Var sidans vanliga vertikala luft bor när den täcker viewporten. */
  viewportInset?: "app" | "safe";
  /**
   * `false` = sidan har INGET eget lager (`will-change`) medan den står still, bara
   * medan den rör sig. ⛔ Krävs på sidor som ritar en `position: fixed`-yta i sig
   * själva (en `Modal`, ett verktyg i helskärm): ett vilande transformlager blir
   * deras behållare, så dialogen följer med i rullningen i stället för skärmen.
   */
  restLayer?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const contentRef = useRef<HTMLDivElement>(null);
  const underlayRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const hasUnderlayRef = useRef(false);
  const finishEnterRef = useRef<() => void>(() => {});
  const goBackRef = useRef(() => {});
  goBackRef.current = () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push(fallback);
  };

  useLayoutEffect(() => {
    const underlay = underlayRef.current;
    const dim = dimRef.current;
    const content = contentRef.current;
    if (!underlay || !content) return;
    const snapshot = getRouteSwipeSnapshot(pathname);
    if (!snapshot) return;

    const scroll = document.createElement("div");
    // Klonen ligger i en fixed viewport, till skillnad från originalet i
    // dokumentflödet. Den sparade toppositionen återger därför exakt samma
    // safe-area och scroll-läge som produkt-overlayns riktiga underliggare.
    scroll.style.transform = `translateY(${snapshot.top}px)`;
    // Effektens setup/cleanup körs två gånger i React Strict Mode. Klona därför
    // den sparade noden här också; att flytta originalet hade lämnat andra
    // setup-varvet utan bakgrund och gjort felet osynligt bara i produktion.
    scroll.appendChild(snapshot.shell.cloneNode(true));
    underlay.appendChild(scroll);
    hasUnderlayRef.current = true;
    // Förbrukas EFTER Strict Modes andra varv (setup → cleanup → setup är
    // synkront), så båda varven hittar kopian men ingen senare pathname-ändring
    // på samma rutt (flödets flikbyte) spelar inglidningen en gång till.
    window.setTimeout(() => consumeRouteSwipeSnapshot(snapshot), 0);

    let firstFrame = 0;
    let secondFrame = 0;
    let finishTimer = 0;
    const finishEnter = () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
      window.clearTimeout(finishTimer);
      hideUnderlayLayers(underlay, dim);
      if (!restLayer) content.style.willChange = "";
      content.style.transition = "none";
      content.style.transform = "";
      content.style.position = "";
      content.style.zIndex = "";
      content.style.minHeight = "";
      content.style.borderTopLeftRadius = "";
      content.style.borderBottomLeftRadius = "";
      content.style.overflow = "";
      content.style.boxShadow = "";
      finishEnterRef.current = () => {};
    };
    finishEnterRef.current = finishEnter;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!reduceMotion) {
      // Den nya vyn glider in ÖVER den sparade, som samtidigt drar sig en
      // fjärdedel åt vänster och tonas ned (se paintUnderlay överst i filen).
      showUnderlay(underlay, dim);
      paintUnderlay(underlay, dim, 1, null);
      if (!restLayer) content.style.willChange = "transform";
      content.style.transition = "none";
      content.style.transform = "translateX(100%)";
      content.style.position = coverViewport ? "fixed" : "relative";
      content.style.zIndex = "1";
      content.style.minHeight = `${window.innerHeight}px`;
      firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          const transform = pageMotionTransition("transform", PAGE_ENTER_DURATION_MS);
          content.style.transition = transform;
          content.style.transform = "translateX(0px)";
          paintUnderlay(underlay, dim, 0, PAGE_ENTER_DURATION_MS);
          finishTimer = window.setTimeout(finishEnter, PAGE_ENTER_DURATION_MS + 20);
        });
      });
    }

    return () => {
      finishEnter();
      // Bakgrunden behålls när ingen ny kopia väntar: flödets flikbyte ändrar
      // pathname utan navigering, och bakåtsvepet från listan ska fortfarande
      // visa sidan man kom ifrån. Väntar en ny kopia tar nästa varv över.
      if (!hasPendingRouteSwipeSnapshot()) return;
      hasUnderlayRef.current = false;
      underlay.replaceChildren();
    };
  }, [pathname, coverViewport, restLayer]);

  useEffect(() => {
    const el = contentRef.current;
    const underlay = underlayRef.current;
    const dim = dimRef.current;
    if (!el) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let dx = 0;
    let width = 1;
    let frame = 0;
    let revealed = false;
    let dragging = false;
    let axis: "x" | "y" | null = null;

    // Touchmove kan komma tätare än skärmen ritar. Sampla fingret en gång per
    // bildruta (samma regel som produkt-overlayn) — här flyttas två ytor.
    const paintDrag = () => {
      frame = 0;
      el.style.transform = `translateX(${dx}px)`;
      if (revealed) paintUnderlay(underlay, dim, dx / width, null);
    };
    const flushDrag = () => {
      if (!frame) return;
      window.cancelAnimationFrame(frame);
      paintDrag();
    };

    const revealUnderlay = () => {
      if (revealed || !hasUnderlayRef.current || !underlay) return;
      revealed = true;
      width = el.offsetWidth || 1;
      showUnderlay(underlay, dim);
      paintUnderlay(underlay, dim, 0, null);
      el.style.position = coverViewport ? "fixed" : "relative";
      el.style.zIndex = "1";
      // ⛔ Innehållssidorna har normalt transparent bakgrund eftersom marketing-
      // skalet målar svart bakom dem. När den förra vyn ligger MELLAN skalet och
      // den nya måste den nya sidans egen yta vara ogenomskinlig, annars syns båda
      // sidornas text ovanpå varandra. Minhöjden täcker även en kort sida.
      el.style.minHeight = `${window.innerHeight}px`;
    };

    const roundLeadingEdge = () => {
      // Den rundade framkanten ger detaljen en synlig, mjuk separation från
      // den stillastående sidan bakom utan en extra animerad yta.
      el.style.borderTopLeftRadius = "20px";
      el.style.borderBottomLeftRadius = "20px";
      el.style.overflow = "hidden";
      el.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.22)";
    };

    const hideUnderlay = () => {
      revealed = false;
      hideUnderlayLayers(underlay, dim);
      if (!restLayer) el.style.willChange = "";
      el.style.position = "";
      el.style.zIndex = "";
      el.style.minHeight = "";
      el.style.borderTopLeftRadius = "";
      el.style.borderBottomLeftRadius = "";
      el.style.overflow = "";
      el.style.boxShadow = "";
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX > EDGE_ZONE_PX) return;
      if ((e.target as HTMLElement | null)?.closest?.("[data-swipe-ignore]")) return;
      // Om användaren hinner ta tag i sidan under öppningsanimationen lämnas
      // kontrollen direkt till fingret från ett rent, stabilt grundläge.
      finishEnterRef.current();
      dragging = true;
      axis = null;
      dx = 0;
      startX = t.clientX;
      startY = t.clientY;
      startT = e.timeStamp;
      width = el.offsetWidth || 1;
      el.style.transition = "none";
      if (!restLayer) el.style.willChange = "transform";
      // Förbered underlägget REDAN NU på helsidesvyer: ytan hinner bli klar bakom
      // den täckande sidan innan fingret rört sig åtta pixlar, så starten inte hackar.
      if (coverViewport && !reduceMotion) revealUnderlay();
    };
    const onMove = (e: TouchEvent) => {
      if (!dragging) return;
      const t = e.touches[0];
      const mx = t.clientX - startX;
      const my = t.clientY - startY;
      if (axis === null) {
        axis = lockAxis(mx, my);
        if (axis === null) return;
        // Ett vanligt lodrätt drag är ofta lite snett. Bakåtgesten får bara
        // vinna när riktningen är tydligt åt höger, annars känns listor som
        // om de går att dra i sidled medan man försöker läsa vidare.
        if (axis === "y" || mx <= 0 || Math.abs(mx) <= Math.abs(my) * 1.35) {
          dragging = false;
          if (revealed) hideUnderlay();
          else if (!restLayer) el.style.willChange = "";
          return;
        }
        revealUnderlay();
        roundLeadingEdge();
      }
      e.preventDefault();
      dx = Math.max(0, mx);
      if (!frame) frame = window.requestAnimationFrame(paintDrag);
    };

    const springBack = () => {
      flushDrag();
      const duration = reduceMotion ? 0 : swipeSettleDuration(dx / width, false);
      el.style.transition = reduceMotion ? "none" : pageMotionTransition("transform", duration);
      el.style.transform = "translateX(0px)";
      if (revealed) paintUnderlay(underlay, dim, 0, reduceMotion ? null : duration);
      window.setTimeout(() => {
        el.style.transition = "none";
        el.style.transform = "";
        hideUnderlay();
      }, duration + 20);
    };

    const onEnd = (e: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      if (axis !== "x") {
        el.style.transform = "";
        hideUnderlay();
        return;
      }
      flushDrag();
      const dt = Math.max(1, e.timeStamp - startT);
      if (resolveBackSwipe({ dx, width, velocityPxPerMs: dx / dt })) {
        if (reduceMotion) {
          goBackRef.current();
          return;
        }
        const duration = swipeSettleDuration(dx / width, true);
        el.style.transition = pageMotionTransition("transform", duration);
        el.style.transform = `translateX(${width}px)`;
        // Sidan under glider tillbaka på plats och ljusnar: när den riktiga
        // sidan sedan visas står kopian redan exakt där.
        if (revealed) paintUnderlay(underlay, dim, 1, duration);
        window.setTimeout(() => goBackRef.current(), duration);
        return;
      }
      springBack();
    };

    const onCancel = () => {
      if (!dragging) return;
      dragging = false;
      // ⛔ OS:et kan avbryta touchen vid t.ex. en systemgest eller notis. Ett
      // touchcancel är aldrig ett godkänt släpp och får därför inte råka
      // navigera bakåt bara för att hastigheten hann passera tröskeln.
      if (axis === "x") springBack();
      else {
        el.style.transform = "";
        hideUnderlay();
      }
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onCancel);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
    };
  }, [coverViewport, restLayer]);

  return (
    <div className={cn("relative", className)}>
      <div
        ref={underlayRef}
        data-swipe-back-underlay
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 hidden overflow-hidden bg-surface"
      />
      {/* Nedtoningen över sidan under: en enfärgad yta, billig att tona. */}
      <div
        ref={dimRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 hidden bg-black"
        style={{ opacity: 0 }}
      />
      <div
        ref={contentRef}
        // Rullytan på helsidesvyer: sidor som vill rulla till toppen frågar efter den.
        data-swipe-back-scroll={coverViewport ? "" : undefined}
        className={cn(
          "bg-surface",
          restLayer && "will-change-transform",
          // `fixed` lämnar dokumentets body-padding bakom sig. Helsidesytan
          // måste därför själv ta över både statusfältets inset och AppShells
          // vanliga py-6, annars hamnar samtalshuvudet under Dynamic Island.
          coverViewport && [
            // En fixed helskärmsyta lämnar annars sidans dokument-scroll bakom
            // sig. Den egna scrollcontainern gör långa listor (som Nyheter)
            // rullbara utan att den övre svepytan tappar viewporten.
            // overscroll-none (inte contain): contain stoppar bara kedjningen, iOS
            // gummibandar ändå hela ytan inkl. namnraden — samma regel som `html`.
            "fixed inset-0 z-30 overflow-y-auto overscroll-none lg:static lg:z-auto lg:overflow-visible",
            viewportInset === "app"
              ? "pt-[calc(env(safe-area-inset-top)+1.5rem)] lg:pt-0"
              : "pt-[env(safe-area-inset-top)] lg:pt-0",
          ]
        )}
      >
        {children}
      </div>
    </div>
  );
}
