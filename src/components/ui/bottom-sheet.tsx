"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { onOverlayElevationChange, overlayIsElevated } from "@/lib/product-overlay-open";
import { useKeyboardHeight } from "@/hooks/use-keyboard-height";
import { useEventCallback } from "@/hooks/use-event-callback";
import { classifyDrag, shouldCloseSheet } from "@/lib/sheet-drag";

// ⛔ Kommentarer kan öppnas ovanpå en butiks statusark. Ett stängt översta
// ark får inte låsa upp sidan bakom det andra, även vid samtidig navigering.
let openSheets = 0;
let overflowBeforeSheets = "";
/** Nedglidningens längd (= `duration-300` på panelen och mörkningen). */
const SHEET_CLOSE_MS = 300;

/**
 * Bred skärm (lg)? Läses SYNKRONT (samma som `explore-sheet.tsx`) så att ett ark som monteras
 * först när det öppnas ritas direkt i rätt form. Servern och hydreringen svarar "telefon".
 */
const WIDE = "(min-width: 1024px)";
function subscribeWide(onChange: () => void): () => void {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const wideNow = (): boolean => window.matchMedia(WIDE).matches;
const wideOnServer = (): boolean => false;

/**
 * Bottenark — appens ENDA glid-upp-panel.
 *
 * Formen kommer från katalogens filter-/sorteringsark: mörk överlagring, rundad
 * panel som glider upp underifrån, draghandtag, rubrikrad med valfri åtgärd till
 * höger, scrollande kropp och en fast fot med huvudknappen. Den formen är nu
 * appens standard för "välj något och bekräfta" på mobil (ägarbeslut 2026-08-02:
 * snabbtillägget skulle kännas som filtren, inte som en popover vid knappen).
 *
 * ⛔ EN implementation, inte två. Tangentbordsmätningen nedan är den kluriga
 * delen och den har en dokumenterad Capacitor-fälla — den får inte kopieras runt
 * i appen. Anropare skickar in innehåll och fot, inget mer.
 *
 * SVEP NEDÅT STÄNGER (2026-09-05, ägaren om paywall-arket: "jag kan inte svepa
 * ner det, jag måste trycka Inte nu"). Gesten är porterad rakt av från skannerns
 * ark, som betalade för läxorna — se kommentaren vid effekten och
 * `lib/sheet-drag.ts`, där själva domen bor och är testad.
 *
 * ⛔ BRED SKÄRM (lg) = PANELEN TILL HÖGER UNDER SIDHUVUDET (ägaren 2026-12-05: "popuperna är inte
 * gjorda för datorn" — tilläggsarket låg som ett telefonark längst ned på skärmen). Samma form som
 * Samlingens, kortvyns och Utforskas paneler (`samling-v2-panel.tsx`): 420 px, glider in från höger,
 * kryss uppe till vänster, ingen dragning. Anroparens `panelClassName` är telefonens form och gäller
 * INTE där — allt ark-innehåll får panelens bredd, utan att varje anropare behöver veta om det.
 */
export interface BottomSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Skärmläsaretikett för den osynliga stäng-ytan bakom panelen. */
  closeLabel: string;
  /**
   * Valfri textknapp längst till höger i rubrikraden ("Rensa").
   * `tone: "danger"` för en åtgärd som tar bort något — då är den röd, inte
   * diskret grå, för en knapp som raderar får aldrig se ut som en bisak.
   */
  headerAction?: { label: string; onClick: () => void; tone?: "default" | "danger" | "accent" };
  /** Rubriken centrerad (väljar-ark: "Version" mitt i, "Klar" till höger). */
  centerTitle?: boolean;
  /**
   * Utan rubrikrad — bara handtaget (tilläggsarket ritar sin egen överdel). `title`
   * används då bara som skärmläsaretikett.
   */
  bare?: boolean;
  /** Ritas bakom innehållet, klippt mot panelens runda hörn (t.ex. kortets suddiga konst). */
  background?: ReactNode;
  children: ReactNode;
  /** Fast fot. Utelämnas den får arket ingen fot alls. */
  footer?: ReactNode;
  /**
   * Lyft arket över en helskärmsvärd (skannern är fixed z-[60] över hela appen).
   * Samma mekanism som produkt-overlayn — se registerFullscreenHost i
   * lib/product-overlay-open.ts. Default z-50: över sidans header, under skannern.
   */
  elevated?: boolean;
  /**
   * Extra klasser på själva panelen — t.ex. `sm:max-w-md sm:mx-auto` för ett ark som
   * inte ska spänna hela fönsterbredden på desktop. Mobilens form är alltid densamma.
   */
  panelClassName?: string;
  /**
   * Arket håller på att stängas: panelen glider NED och överlagringen tonar ut. Ägaren av `open` sätter den
   * och avmonterar ~280 ms senare (paywall-arket, 2026-11-28: arket försvann tvärt medan nya skannerns ark gled).
   */
  closing?: boolean;
}

export function BottomSheet({
  open,
  title,
  onClose: onCloseProp,
  closeLabel,
  headerAction,
  centerTitle = false,
  bare = false,
  background,
  children,
  footer,
  elevated = false,
  panelClassName,
  closing = false,
}: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // onClose är typiskt en inline-arrow hos anroparen (ny identitet varje
  // rendering). Stabil identitet här, annars rivs och sätts drag-lyssnarna om
  // vid varje rendering — mitt i ett svep har den nya uppsättningen aldrig sett
  // touchstart och arket fryser (skannerns bugg 2026-08-04). Samma skäl som att
  // Escape-effekten inte får starta om vid varje tangenttryck (fokus stjäls,
  // tangentbordet stängs).
  const onClose = useEventCallback(onCloseProp);

  /**
   * ⛔ SAMMA RÖRELSE SOM SAMLINGENS ARK (ägaren 2026-12-02: Utforskas set-ark gled i en annan fart och
   * försvann tvärt, medan kortarket i Samlingen gled ned). Takten är `V2Sheet`s (scanner-v2-chrome.tsx):
   * upp på 0,4 s med kurvan (.22,1,.36,1), ned på 0,3 s ease-in, mörkningen tonar 0,3 s. Arket ligger
   * därför kvar monterat ~300 ms efter att `open` blivit false och glider ned med SENASTE innehållet
   * (anroparen har ofta redan nollat det som arket visade).
   */
  const [mounted, setMounted] = useState(open);
  /**
   * Uppglidningen har landat: animationen tas bort. ⛔ Annars glider arket aldrig NED — tas animationen bort
   * i samma bildruta som nedglidningen börjar startar webbläsaren ingen övergång, och arket försvinner tvärt
   * (samma lösning som `V2Sheet`s `entered`).
   */
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!open) setEntered(false);
  }, [open]);
  useEffect(() => {
    if (open) {
      setMounted(true);
      // Öppnat igen mitt i en nedglidning (eller efter ett drag): inget kvar från förra gången.
      const panel = panelRef.current;
      if (panel) {
        panel.style.transition = "";
        panel.style.transform = "";
        panel.style.animation = "";
      }
      return;
    }
    if (!mounted) return;
    const id = window.setTimeout(() => setMounted(false), SHEET_CLOSE_MS);
    return () => window.clearTimeout(id);
  }, [open, mounted]);
  const leaving = closing || !open;
  const kept = useRef({ children, footer, background });
  if (open && !closing) kept.current = { children, footer, background };
  const shown = leaving ? kept.current : { children, footer, background };

  // Tangentbordshöjd → arket lyfts ovanför tangentbordet i stället för att hamna
  // bakom det (prisfältets sifferknappsats täckte hela panelen). Mätningen delas
  // med modalen och chatten — se hooks/use-keyboard-height.ts.
  const kbHeight = useKeyboardHeight(open);

  // ⛔ ARKET FÖLJER PRODUKT-OVERLAYN UPP (2026-11-26). Medan en helskärmsvärd är
  // anmäld (sökläget, skannern) ligger overlayn på z-[70] — och ett ark på z-50
  // öppnades då BAKOM den: "Lägg till i samling" och "Bevaka" på en produkt som
  // öppnats ur sökläget gjorde ingenting synligt (arket hämtade sitt data, låste
  // sidans scroll och gick aldrig att se eller bekräfta). Löst HÄR i stället för
  // med `elevated` per anropare — den propen hade redan glömts på tilläggsarket,
  // bevakningsarket och deras väljare. Portalen ligger sist i <body>, så samma
  // z-index som overlayn målas ovanpå den.
  const hostElevated = useSyncExternalStore(onOverlayElevationChange, overlayIsElevated, () => false);
  const wide = useSyncExternalStore(subscribeWide, wideNow, wideOnServer);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
        if (dialogs[dialogs.length - 1] !== panelRef.current?.closest('[role="dialog"]')) return;
        e.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    if (openSheets++ === 0) overflowBeforeSheets = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (--openSheets === 0) document.body.style.overflow = overflowBeforeSheets;
    };
  }, [open, onClose]);

  /**
   * SVEP NEDÅT FÖR ATT STÄNGA — porterat från skannerns ark (skanna/page.tsx).
   *
   * ⛔ TOUCH-EVENTS, INTE POINTER-EVENTS. I WebKit avbryter ETT `preventDefault()`
   * på touchmove hela pointer-strömmen (`pointercancel`), och studsvakten i
   * `pwa-register.tsx` gör precis det på nedåtdrag när sidan står i topp. Touch-
   * events överlever; pointer gör det inte. Vakten opt-outar dessutom via
   * `data-drag-surface` på panelen.
   *
   * ⛔ RIKTNINGEN AVGÖRS UNDER WEBBLÄSARENS EGEN TRÖSKEL (3 px, `DIRECTION_PX`):
   * ett långsamt svep levererar 1–2 px per ruta, och passerar webbläsarens
   * ~5 px först tar DEN gesten och skickar touchcancel. Domen bor i
   * `lib/sheet-drag.ts` (testad) — ändra trösklarna där, aldrig här.
   *
   * TRE SAKER PÅ SAMMA YTA: vågrätt drag → någon annans (en chip-rad); drag uppåt
   * eller kroppen redan nedscrollad → vanlig scroll; drag nedåt i topp → vårt, och
   * arket följer fingret. Handtaget + rubrikraden (`data-sheet-handle`) startar
   * alltid ett drag; kroppen bara när den står i topp.
   *
   * STÄNGER PÅ STRÄCKA **ELLER** FART (`shouldCloseSheet`).
   */
  useEffect(() => {
    // Panelen på bred skärm dras inte — krysset, Escape och ett klick utanför stänger.
    if (!open || wide) return;
    const panel = panelRef.current;
    if (!panel) return;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastT = 0;
    let vy = 0;
    let dy = 0;
    let dragging = false;
    /** Gesten får bli vår (rätt startpunkt), men riktningen är ännu oläst. */
    let eligible = false;
    /** Riktningen är läst och den var nedåt — vi äger gesten. */
    let owning = false;
    let fromHandle = false;
    let fromRail = false;

    const begin = (x: number, y: number, t: number) => {
      startX = x;
      startY = y;
      lastY = y;
      lastT = t;
      dy = 0;
      vy = 0;
      eligible = true;
      owning = false;
      dragging = true;
    };

    const abort = () => {
      dragging = false;
      eligible = false;
      owning = false;
      panel.style.transition = "";
      panel.style.transform = "";
    };

    /** true = vi äger gesten och anroparen ska blockera native scroll. */
    const move = (x: number, y: number, t: number): boolean => {
      if (!dragging || !eligible) return false;
      const ddx = x - startX;
      const ddy = y - startY;
      if (!owning) {
        const decision = classifyDrag(ddx, ddy, fromHandle, fromRail);
        if (decision === "wait") return false;
        // En gest vi lämnat ifrån oss tas ALDRIG tillbaka mitt i.
        if (decision === "release") {
          abort();
          return false;
        }
        owning = true;
        // animate-slide-up (fill-mode both) pinnar transform och överröstar vår
        // inline-transform → måste rensas, annars syns ingen följning/glid.
        panel.style.animation = "none";
        panel.style.transition = "none";
      }
      dy = Math.max(0, ddy);
      if (t > lastT) {
        vy = (y - lastY) / (t - lastT);
        lastY = y;
        lastT = t;
      }
      panel.style.transform = `translateY(${dy}px)`;
      return true;
    };

    const finish = () => {
      if (!dragging) return;
      dragging = false;
      eligible = false;
      // Riktningen hann aldrig läsas (en tapp) — inget att ångra, inget att stänga.
      if (!owning) return;
      owning = false;
      panel.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
      if (shouldCloseSheet(dy, vy)) {
        // Som Samlingens ark: arket glider ned härifrån och stängs direkt (mörkningen tonar samtidigt).
        panel.style.transform = "translateY(101%)";
        onClose();
      } else {
        panel.style.transform = "";
      }
    };

    const isHandle = (target: EventTarget | null) =>
      !!(target as HTMLElement | null)?.closest?.("[data-sheet-handle]");

    /** En nästlad lodrät lista som inte står i topp → upp/ned är dess egen scroll. */
    const startsInScrolledList = (target: EventTarget | null) => {
      let el = target as HTMLElement | null;
      while (el && el !== panel) {
        if (el.scrollHeight > el.clientHeight + 1 && el.scrollTop > 0) return true;
        el = el.parentElement;
      }
      return false;
    };
    /** En sidledsscroller (chip-rad) — vår bara om draget är tydligt lodrätt. */
    const startsInHorizontalScroller = (target: EventTarget | null) => {
      let el = target as HTMLElement | null;
      while (el && el !== panel) {
        if (el.scrollWidth > el.clientWidth + 1) {
          const ox = getComputedStyle(el).overflowX;
          if (ox === "auto" || ox === "scroll") return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        abort();
        return;
      }
      fromHandle = isHandle(e.target);
      fromRail = !fromHandle && startsInHorizontalScroller(e.target);
      // Kroppen får bara starta ett drag när den redan står i topp — annars
      // vore varje scroll uppåt en stängning.
      if (!fromHandle && startsInScrolledList(e.target)) {
        dragging = false;
        eligible = false;
        return;
      }
      begin(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!dragging || e.touches.length !== 1) return;
      const own = move(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp);
      // Vi äger gesten: utan detta scrollar/studsar WebView:n samtidigt som
      // arket följer fingret — och värre, den TAR gesten och skickar touchcancel.
      // Sker bara efter riktningsbeslutet (3 px), så vågräta svep i en chip-rad
      // aldrig blockeras.
      if (own && e.cancelable) e.preventDefault();
    };

    // MUS: pointer-events duger på desktop (ingen touchmove-vakt, ingen WebView
    // som avbryter). Touch går uteslutande via touch-events ovan.
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      fromHandle = isHandle(e.target);
      fromRail = false;
      if (!fromHandle && startsInScrolledList(e.target)) return;
      begin(e.clientX, e.clientY, e.timeStamp);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      move(e.clientX, e.clientY, e.timeStamp);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      finish();
    };

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", finish);
    // Ett avbrott (systemgest, inkommande samtal) döms som ett släpp och lämnar
    // ALDRIG gesten hängande.
    panel.addEventListener("touchcancel", finish);
    panel.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", finish);
      panel.removeEventListener("touchcancel", finish);
      panel.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [open, onClose, wide]);

  if ((!open && !mounted) || typeof document === "undefined") return null;

  /**
   * ⛔ PORTAL TILL <body> — ARKET FÅR INTE RENDERAS DÄR DET ÅBEROPAS.
   *
   * `position: fixed` räknas mot närmaste förfader med `transform`, `filter`,
   * `perspective`, `contain` eller `will-change` — en sådan förfader blir
   * containing block även för fixed. Produktkortet har `hover:-translate-y-0.5
   * active:scale-[0.98]` OCH `overflow-hidden`, så snabbtilläggets ark ritades
   * INUTI kortet och klipptes mot dess kant i stället för att täcka skärmen
   * (rapporterat 2026-08-02, syntes som ett ark inklämt i ett kort i rutnätet).
   *
   * Portalen tar arket ur komponentträdets DOM-position men BEHÅLLER det i
   * React-trädet — context och event-bubbling fungerar som vanligt, vilket är
   * skälet att anropare inte behöver ändras.
   */
  return createPortal(
    <div
      // Överlagringen slutar där tangentbordet börjar → panelen (justify-end)
      // landar ovanpå det, och max-h räknas mot den mindre ytan så innehållet
      // scrollar i stället för att tryckas utanför skärmen.
      className={cn(
        "fixed inset-x-0 bg-black/55 transition-opacity duration-300",
        // Bred skärm: lagret börjar under sajtens sidhuvud (64 px) så att huvudet ligger kvar.
        wide ? (elevated || hostElevated ? "top-0" : "top-16") : "top-0 flex flex-col justify-end",
        // Mörkningen tonar in som Samlingens. ⛔ Bara medan arket är öppet: en fylld animation hade hållit
        // opaciteten på 1 och vunnit över utoningen.
        leaving ? "pointer-events-none opacity-0" : !entered && "animate-[sheet-dim_0.3s_ease-out_both]",
        // ⛔ INGEN OSKÄRPA ÖVER EN HELSKÄRMSVÄRD (skannern): att sudda en levande kamerabild varje bildruta medan
        // arket glider är det som hackade (ägaren 2026-11-28). Mörkningen räcker där.
        elevated || hostElevated ? "z-[70]" : "z-50",
        !(elevated || hostElevated) && !wide && "backdrop-blur-[3px]",
      )}
      style={{ bottom: kbHeight }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-hidden={leaving || undefined}
      // Klick i arket får aldrig nå kortets "stretched link". Portalen ligger på
      // <body>, men React låter events bubbla i KOMPONENTTRÄDET — alltså
      // tillbaka in i kortet som öppnade arket.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={panelRef}
        // Studsvakten i pwa-register.tsx lämnar ytor med data-drag-surface ifred —
        // annars preventDefault:ar den vårt nedåtdrag och gesten dör mitt i.
        data-drag-surface=""
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) setEntered(true);
        }}
        className={cn(
          wide
            ? "absolute inset-y-0 right-0 flex w-[420px] max-w-full flex-col border-l border-white/[0.12] bg-[#121214] will-change-transform"
            : "relative flex max-h-[84%] flex-col rounded-t-[20px] bg-surface pt-2 shadow-[0_-1px_0_0_rgba(255,255,255,0.06)] will-change-transform",
          // Uppglidningens animation pinnar transform (fill-mode both) — vid stängning byts den mot en övergång.
          leaving
            ? wide
              ? "translate-x-[102%] transition-transform duration-300 ease-in"
              : "translate-y-[101%] transition-transform duration-300 ease-in"
            : !entered && (wide ? "animate-[sheet-side_0.4s_cubic-bezier(0.22,1,0.36,1)_both]" : "animate-[scanv2-sheet_0.4s_cubic-bezier(0.22,1,0.36,1)_both]"),
          shown.background != null && "overflow-hidden",
          !wide && panelClassName
        )}
      >
        {shown.background != null && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {shown.background}
          </div>
        )}
        {/* Handtag + rubrikrad = alltid en dragyta, oavsett hur kroppen står. */}
        <div data-sheet-handle="" className={cn("relative select-none", !wide && "cursor-grab touch-none")}>
          {wide ? (
            <div className="flex h-12 items-center px-3">
              <button
                type="button"
                aria-label={closeLabel}
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#d4d4d8] transition-colors hover:bg-white/[0.06]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                "mx-auto mt-1.5 block h-1 w-9 rounded-full",
                bare ? "mb-1 bg-ink/35" : "mb-3 bg-surface-border"
              )}
            />
          )}
          {!bare && (
            <div
              className={cn(
                "flex items-center pb-3",
                wide ? "px-5" : "px-[18px]",
                centerTitle && !wide ? "relative min-h-[28px] justify-center" : "justify-between"
              )}
            >
              <p className={cn("font-bold text-ink", wide ? "text-[22px] tracking-tight" : "text-base tracking-[-0.01em]")}>{title}</p>
              {headerAction && (
                <button
                  type="button"
                  onClick={headerAction.onClick}
                  className={cn(
                    "transition-colors",
                    centerTitle && !wide && "absolute right-[18px] top-1/2 -translate-y-1/2",
                    headerAction.tone === "danger"
                      ? "text-xs font-semibold text-fall hover:text-fall/80"
                      : headerAction.tone === "accent"
                        ? "py-2 text-[15px] font-bold text-holo-cyan"
                        : "text-xs font-medium text-ink-faint hover:text-ink"
                  )}
                >
                  {headerAction.label}
                </button>
              )}
            </div>
          )}
        </div>
        <div className={cn("relative min-h-0 flex-1 overflow-y-auto", wide ? "overscroll-contain px-5" : "px-[18px]")}>{shown.children}</div>
        {shown.footer && (
          <div
            className={cn(
              "relative pt-3.5",
              wide ? "px-5" : "px-[18px]",
              // Tangentbord uppe: överlagringen slutar redan ovanför det → ingen
              // extra säkerhetsmarginal (den hade lyft knappen 30px för högt).
              wide ? "pb-6" : kbHeight > 0 ? "pb-3.5" : "pb-[max(1.875rem,env(safe-area-inset-bottom))]"
            )}
          >
            {shown.footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/** Huvudknappen i ett bottenarks fot — samma vikt/form som filtrens "Visa N". */
export function BottomSheetCta({
  children,
  onClick,
  disabled,
  tone = "default",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** `danger` = röd fot för en bekräftelse som tar bort något. */
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "w-full rounded-[10px] px-4 py-3.5 text-sm font-bold tabular-nums text-surface transition-opacity active:opacity-90 disabled:opacity-50",
        tone === "danger" ? "bg-fall/90 hover:bg-fall" : "bg-holo-cyan"
      )}
    >
      {children}
    </button>
  );
}
