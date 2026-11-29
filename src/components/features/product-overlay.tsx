"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "@/i18n/navigation";
import type { ProductDetailData } from "@/services/products";
import { ProductDetailView } from "@/components/features/product-detail-view";
import {
  registerOverlayOpen,
  notifyProductOverlayOpen,
  onOverlayElevationChange,
  overlayIsElevated,
} from "@/lib/product-overlay-open";
import { resolveBackSwipe } from "@/lib/swipe-gesture";
import {
  PAGE_ENTER_DURATION_MS,
  hideUnderlayLayers,
  pageMotionTransition,
  paintUnderlay,
  showUnderlay,
  swipeSettleDuration,
} from "@/lib/page-motion";
import { cloneSwipeShell } from "@/components/layout/route-swipe-snapshot";

/**
 * Produkt-overlay: öppnar produktdetaljer OVANPÅ den fortfarande monterade
 * listan (Utforska/Portfölj) istället för att navigera bort. Då kan man svepa
 * höger och se den RIKTIGA föregående skärmen glida fram under fingret — och
 * komma tillbaka exakt där man var. Inga route-/layout-ändringar → ISR-cachen
 * och kostnadsmodellen är orörda. Bara touch (mobil/app); desktop navigerar
 * som vanligt till SSR-sidan.
 *
 * Historik: vi pushar en history-post med SAMMA url (bara en markör) → back/svep/
 * Android-bakåt stänger overlayn utan att rendera om listan. Riktiga länk-klick
 * (brödsmula/set/flik) stänger overlayn och navigerar.
 */
function productSlug(href: string | null): string | null {
  if (!href) return null;
  let path = href;
  if (/^https?:\/\//.test(href)) {
    try {
      path = new URL(href).pathname;
    } catch {
      return null;
    }
  }
  // Valfritt locale-prefix (/en) framför — engelska URL:er är /en/produkter/...
  const m = path.match(/^(?:\/[a-z]{2})?\/produkter\/([^/?#]+)$/);
  return m ? m[1] : null;
}

export function ProductOverlayHost() {
  const [slug, setSlug] = useState<string | null>(null);
  const [data, setData] = useState<ProductDetailData | null>(null);
  const [panelEntering, setPanelEntering] = useState(false);
  const slugRef = useRef<string | null>(null);
  const panelEnteringRef = useRef(false);
  const cache = useRef(new Map<string, Promise<ProductDetailData | null>>());
  // Hela produktytan — även safe-area-remsan — måste följa samma transform.
  // Annars lämnas en svart remsa kvar vid överkanten medan innehållet sveps ut.
  const motionRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // SIDAN UNDER (ägarbeslut 2026-11-29, parallax): en frånkopplad kopia av sidan man
  // stod på, tagen när produkten öppnas. Den flyttas och tonas — ALDRIG den riktiga
  // listan under (det var den som hackade förr: två långa ytor att sätta ihop).
  const underlayRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const shellCopyRef = useRef<{ shell: HTMLElement; top: number } | null>(null);
  const hasUnderlayRef = useRef(false);
  const pathname = usePathname();
  // Läses vid montering OCH via prenumeration: skannern kan ha anmält sig före
  // oss, och då räcker inte enbart en framtida händelse.
  const [elevated, setElevated] = useState(overlayIsElevated);

  useEffect(() => onOverlayElevationChange(setElevated), []);

  const fetchDetail = useCallback((s: string) => {
    let p = cache.current.get(s);
    if (!p) {
      p = fetch(`/api/products/${s}/detail`)
        .then((r) => (r.ok ? (r.json() as Promise<ProductDetailData>) : null))
        .catch(() => null);
      cache.current.set(s, p);
    }
    return p;
  }, []);

  const open = useCallback(
    (s: string) => {
      const wasOpen = slugRef.current !== null;
      if (!wasOpen) {
        panelEnteringRef.current = true;
        setPanelEntering(true);
        // Ta kopian NU, innan något ändras under. ⛔ Inte ovanpå en helskärmsvärd
        // (skannern): där är det skannern som ligger under, inte den här sidan.
        shellCopyRef.current = overlayIsElevated() ? null : cloneSwipeShell();
      }
      slugRef.current = s;
      setSlug(s);
      setData(null);
      notifyProductOverlayOpen();
      panelRef.current?.scrollTo(0, 0); // nytt kort → tillbaka till toppen (namn/bild)
      // En history-markör med SAMMA URL → back/svep stänger utan list-omrendering.
      const here = window.location.href;
      if (wasOpen) window.history.replaceState({ foilioOverlay: true }, "", here);
      else window.history.pushState({ foilioOverlay: true }, "", here);
      void fetchDetail(s).then((d) => {
        if (slugRef.current === s) setData(d);
      });
    },
    [fetchDetail]
  );

  // Registrera den imperativa öppnaren (för kort som navigerar via onClick).
  useEffect(() => {
    registerOverlayOpen(open);
    return () => registerOverlayOpen(null);
  }, [open]);

  // Mjuk stängning (state only) — historiken hanteras av anroparen.
  const softClose = useCallback(() => {
    shellCopyRef.current = null;
    hasUnderlayRef.current = false;
    slugRef.current = null;
    panelEnteringRef.current = false;
    setPanelEntering(false);
    setSlug(null);
    setData(null);
  }, []);

  // Stäng via historiken (back) → popstate → softClose. Används av svep/Escape/✕.
  const close = useCallback(() => {
    if (slugRef.current !== null) window.history.back();
  }, []);

  // Historikmarkören har samma URL som listan. Vid ett färdigt fingersvep kan
  // vi därför visa listan direkt när panelen är utanför skärmen och sedan
  // städa markören. Att vänta på popstate här gjorde returen ryckig på tröga
  // WebViews trots att själva transform-animationen redan var färdig.
  const finishSwipeClose = useCallback(() => {
    if (slugRef.current === null) return;
    softClose();
    window.history.back();
  }, [softClose]);

  // popstate (Android-bakåt, svep-back, browser-back) → stäng.
  useEffect(() => {
    const onPop = () => {
      if (slugRef.current !== null) softClose();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [softClose]);

  // Riktig route-ändring (programmatisk nav) medan overlay öppen → stäng.
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    if (slugRef.current !== null) softClose();
  }, [pathname, softClose]);

  // Klick-delegering: fånga produkt-länkar → öppna overlay. Övriga interna
  // länkar (brödsmula/set/flik) stänger overlayn och navigerar som vanligt.
  // Endast touch — desktop navigerar till SSR-sidan.
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;

    const onPointerDown = (e: PointerEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as
        | HTMLAnchorElement
        | null;
      const s = productSlug(a?.getAttribute("href") ?? null);
      if (s) void fetchDetail(s); // förvärm cachen innan tappet släpps
    };
    // CAPTURE-fas: måste köra FÖRE Next <Link>:s egen onClick (som annars
    // navigerar via routern + preventDefault → vår bubble-listener bommade och
    // overlayn öppnades aldrig). stopPropagation hindrar både routern och
    // webbläsarens default-navigering.
    const onClickCapture = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as
        | HTMLAnchorElement
        | null;
      if (!a) return;
      const href = a.getAttribute("href");
      const s = productSlug(href);
      if (s) {
        e.preventDefault();
        e.stopPropagation();
        open(s);
      } else if (slugRef.current !== null && href?.startsWith("/")) {
        // Annan intern länk inuti overlayn → stäng och låt navigeringen ske.
        softClose();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("click", onClickCapture, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("click", onClickCapture, true);
    };
  }, [open, fetchDetail, softClose]);

  // Sidan under glider en fjärdedel åt vänster och tonas ned medan produkten glider in.
  const isOpen = slug !== null;
  useLayoutEffect(() => {
    if (!isOpen) return;
    const underlay = underlayRef.current;
    const dim = dimRef.current;
    const copy = shellCopyRef.current;
    if (!underlay || !copy) return;
    const scroll = document.createElement("div");
    scroll.style.transform = `translateY(${copy.top}px)`;
    // Strict Mode (bara `next dev`) kör effekten två gånger: kopiera där, flytta i produktion.
    scroll.appendChild(process.env.NODE_ENV === "production" ? copy.shell : copy.shell.cloneNode(true));
    underlay.appendChild(scroll);
    hasUnderlayRef.current = true;

    let firstFrame = 0;
    let secondFrame = 0;
    let finishTimer = 0;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!reduceMotion) {
      showUnderlay(underlay, dim);
      paintUnderlay(underlay, dim, 1, null);
      firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          paintUnderlay(underlay, dim, 0, PAGE_ENTER_DURATION_MS);
          // Klar: göm kopian igen. Produkten täcker allt, och ett vilande lager kostar minne.
          finishTimer = window.setTimeout(() => hideUnderlayLayers(underlay, dim), PAGE_ENTER_DURATION_MS + 20);
        });
      });
    }
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
      window.clearTimeout(finishTimer);
      hideUnderlayLayers(underlay, dim);
      underlay.replaceChildren();
      hasUnderlayRef.current = false;
    };
  }, [isOpen]);

  // Body-scroll-lås + Escape medan overlay öppen.
  useEffect(() => {
    if (!slug) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [slug, close]);

  // Svep höger för att stänga: panelen följer fingret och avtäcker den riktiga,
  // stillastående listan under. Att också flytta hela Explore-vyn gjorde att
  // WebView behövde composita två långa ytor samtidigt och kändes tungt precis
  // när fingret började röra sig. Axis-detektering → vertikalt = native scroll.
  useEffect(() => {
    if (!slug) return;
    const el = motionRef.current;
    if (!el) return;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let dx = 0;
    let frame = 0;
    let dragging = false;
    let axis: "x" | "y" | null = null;

    // På vissa WebViews kommer touchmove tätare än bildskärmen ritar. En
    // style-skrivning per touch kunde då tvinga produktsidan och den riktiga
    // Explore-vyn att konkurrera om samma frame. Sampla i stället senaste
    // fingerläget en gång per animation-frame; fingret äger fortfarande
    // beslutet/preventDefault synkront nedan.
    let width = 1;
    let revealed = false;
    const underlay = underlayRef.current;
    const dim = dimRef.current;
    const revealUnderlay = () => {
      if (revealed || !hasUnderlayRef.current) return;
      revealed = true;
      showUnderlay(underlay, dim);
      paintUnderlay(underlay, dim, 0, null);
    };
    const hideUnderlay = () => {
      if (!revealed) return;
      revealed = false;
      hideUnderlayLayers(underlay, dim);
    };
    const paintDrag = () => {
      frame = 0;
      el.style.transform = `translate3d(${dx}px, 0, 0)`;
      if (revealed) paintUnderlay(underlay, dim, dx / width, null);
    };

    const flushDrag = () => {
      if (!frame) return;
      window.cancelAnimationFrame(frame);
      paintDrag();
    };

    const roundLeadingEdge = () => {
      // Den lilla rundningen låter den riktiga listan bakom läsa som en egen vy
      // när detaljerna lämnar skärmen, utan att lägga till någon ny animation.
      el.style.borderTopLeftRadius = "20px";
      el.style.borderBottomLeftRadius = "20px";
      el.style.overflow = "hidden";
      el.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.22)";
    };

    const resetLeadingEdge = () => {
      el.style.borderTopLeftRadius = "";
      el.style.borderBottomLeftRadius = "";
      el.style.overflow = "";
      el.style.boxShadow = "";
    };

    // TOUCH-events (ej pointer): i iOS-appen (WKWebView) kapar systemets
    // kant-svep (back-gest) annars hela höger-svepet → "stängdes direkt utan att
    // fingret följde". e.preventDefault() på horisontellt touchmove STOPPAR den
    // native gesten OCH ev. horisontell scroll → vår glid vinner. Vertikalt
    // släpps igenom (native scroll). touchmove MÅSTE vara passive:false.
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      // Hoppa över ytor som äger horisontellt drag själva (pris-grafen) → svepet
      // ska inte stänga overlayn när man scrubbar grafen.
      if ((e.target as HTMLElement | null)?.closest?.("[data-swipe-ignore]")) return;
      dragging = true;
      axis = null;
      dx = 0;
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startT = e.timeStamp;
      // Animationen tas bort när den landat. Börjar användaren svepa innan
      // dess event hunnit komma behöver vi fortfarande frisläppa transformen,
      // men en vanlig senare gest ska inte behöva trigga den dyra ändringen.
      if (panelEnteringRef.current) {
        panelEnteringRef.current = false;
        setPanelEntering(false);
        el.style.animation = "none";
      }
      el.style.transition = "none";
      // Kopian av sidan under förbereds redan nu, bakom den täckande produkten,
      // så inget tungt sker i samma bildruta som fingret börjar dra.
      width = el.offsetWidth || 1;
      if (!reduceMotion) revealUnderlay();
    };
    const onMove = (e: TouchEvent) => {
      if (!dragging) return;
      const t = e.touches[0];
      const mx = t.clientX - startX;
      const my = t.clientY - startY;
      if (axis === null) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        axis = mx > Math.abs(my) ? "x" : "y";
        if (axis !== "x") {
          dragging = false; // vertikalt → låt native scroll ta över
          hideUnderlay();
          return;
        }
        roundLeadingEdge();
      }
      e.preventDefault(); // kapa native kant-svep/scroll, vi äger gesten
      dx = Math.max(0, mx);
      if (!frame) frame = window.requestAnimationFrame(paintDrag);
    };
    const settle = (completing: boolean) => {
      const progress = Math.min(1, dx / width);
      const duration = reduceMotion ? 0 : swipeSettleDuration(progress, completing);
      const panelTransition = pageMotionTransition("transform", duration);
      el.style.transition = reduceMotion ? "none" : panelTransition;
      if (completing) {
        el.style.transform = `translate3d(${width}px, 0, 0)`;
        // Sidan under glider tillbaka på plats och ljusnar: när produkten är borta
        // står kopian exakt där den riktiga sidan står.
        if (revealed) paintUnderlay(underlay, dim, 1, reduceMotion ? null : duration);
        window.setTimeout(finishSwipeClose, duration);
      } else {
        el.style.transform = "translate3d(0px, 0, 0)";
        if (revealed) paintUnderlay(underlay, dim, 0, reduceMotion ? null : duration);
        window.setTimeout(() => {
          resetLeadingEdge();
          hideUnderlay();
        }, duration);
      }
    };

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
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
      settle(resolveBackSwipe({ dx, width, velocityPxPerMs: dx / dt }));
    };

    const onCancel = () => {
      if (!dragging) return;
      dragging = false;
      // ⛔ Ett avbrott från operativsystemet är aldrig ett godkänt släpp. Om
      // touchcancel återanvänder onEnd kan en notis/systemgest stänga produkten.
      if (axis === "x") settle(false);
      else {
        el.style.transition = "none";
        el.style.transform = "";
        resetLeadingEdge();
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
  }, [slug, finishSwipeClose]);

  if (!slug) return null;

  return (
    // z-40 = täcker sidans egen header (annars dubbel header). Bottom-flikarna
    // (också z-40 men SENARE i DOM, se layout.tsx) målas ovanpå → syns/klickbara.
    // UNDANTAG: en anmäld helskärmsvärd (skannern, z-[60]) skulle annars måla
    // över oss — se registerFullscreenHost i lib/product-overlay-open.ts.
    <>
    {/* Sidan under (kopia) + nedtoningen: samma lager som produkten men FÖRE den i
        DOM, alltså under den och över sidan. Dolda tills de behövs. */}
    <div
      ref={underlayRef}
      data-swipe-back-underlay
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 hidden overflow-hidden bg-surface ${elevated ? "z-[70]" : "z-40"}`}
    />
    <div
      ref={dimRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 hidden bg-black ${elevated ? "z-[70]" : "z-40"}`}
      style={{ opacity: 0 }}
    />
    <div
      ref={motionRef}
      // bg-surface tätar en subpixel-skarv mellan safe-area-remsan och den
      // scrollande panelen. Utan den kunde den fokuserade turkosa kortkanten
      // från Explore blinka fram som en enda pixel i övre vänsterhörnet.
      className={`${panelEntering ? "overlay-in " : ""}${elevated ? "fixed inset-0 z-[70]" : "fixed inset-0 z-40"} bg-surface will-change-transform`}
      role="dialog"
      aria-label="Produktdetaljer"
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        // ⚠️ overlay-in hade fill-mode:both kvar för alltid. Första
        // touchstarten måste då koppla loss animationen och gav ett synligt
        // ryck. När entrén redan är klar är ytan en vanlig composited yta.
        panelEnteringRef.current = false;
        setPanelEntering(false);
      }}
    >
      {/* Solid safe-area-remsa (bg-surface, som headern) → täcker sidan bakom så
          inget skiner igenom under klockan. Panelen börjar under remsan. */}
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-[env(safe-area-inset-top)] bg-surface"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        style={{ touchAction: "pan-y" }}
        className="absolute inset-x-0 bottom-0 top-[env(safe-area-inset-top)] overflow-y-auto overscroll-none bg-surface pb-[calc(4rem+env(safe-area-inset-bottom))] outline-none"
      >
        {/* Inget logotyphuvud i overlayn sedan 2026-09-05 — produktvyn bär sin
            egen flytande bakåtcirkel (router.back() stänger via history-markören
            → listan avtäcks). Svep-gesten är orörd. */}
        {data ? <ProductDetailView data={data} context="overlay" /> : <DetailSkeleton />}
      </div>
    </div>
    </>
  );
}

/** Samma siluett som vyns "Hjälte"-layout: scen, ark med titel/pris/knappar/graf. */
function DetailSkeleton() {
  return (
    <div>
      <div className="flex h-[300px] items-center justify-center pt-6">
        <div className="skeleton h-[232px] w-[232px] rounded-xl" />
      </div>
      <div className="relative -mt-5 rounded-t-[24px] border-t border-surface-border bg-surface px-2.5 pt-5">
        <div className="skeleton h-7 w-3/4" />
        <div className="skeleton mt-2 h-4 w-1/2" />
        <div className="mt-5 flex items-end justify-between">
          <div>
            <div className="skeleton h-3 w-28" />
            <div className="skeleton mt-2 h-9 w-36" />
          </div>
          <div className="skeleton h-6 w-16 rounded-full" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="skeleton h-12 w-full rounded-lg" />
          <div className="skeleton h-12 w-full rounded-lg" />
        </div>
        <div className="skeleton mt-6 h-44 w-full" />
      </div>
    </div>
  );
}
