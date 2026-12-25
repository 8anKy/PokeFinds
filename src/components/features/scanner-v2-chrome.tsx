"use client";

/**
 * HELA KAMERAVYNS YTA I NYA SKANNERN, som i prototypen (runda 5–17 på canvasen, `SCANNER_V2`):
 *   toppraden  ✕ · "Till <pärm> ▾" · ficklampa
 *   kvotraden  PRO Obegränsat antal skanningar / GRATIS n skanningar kvar
 *   ramen      bara hörn (grå i Auto tills hela kortet syns, annars turkosa), blinkar när bilden tas
 *   zoompillen längs högerkanten
 *   status · sessionspanelen · lägena som ord · galleri · slutare (ring som fylls i Auto) · inställningar
 *
 * ⛔ Den gamla layoutens delar (titelrad, mjuk ram, chip under ramen, rund bock-knapp, gamla zoomraden)
 * ritas ALDRIG tillsammans med den här — skannersidan väljer den ena eller den andra. Ägaren 2026-11-28:
 * "it looks like you have morphed the old design with the new design".
 * ⛔ Ramen mäts av skannersidans captureFrame (getBoundingClientRect) — måtten här är fria att ändra.
 */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useKeyboardHeight } from "@/hooks/use-keyboard-height";
import { shouldCloseSheet } from "@/lib/sheet-drag";
import { ScanModeWords, ScanSessionPanel, ScanStatusLine, type V2Scan } from "@/components/features/scanner-v2";

/**
 * RAMENS YTA OCH KAMERABILDENS LÄGE HÖR IHOP (ägaren 2026-11-29: "our app isn't even aiming at the center").
 * Ramen står mitt i ytan mellan toppraden och den mycket högre bottendelen, alltså en bra bit OVANFÖR skärmens
 * mitt — men kamerabilden fyllde skärmen och hade objektivets mitt i skärmens mitt. Kortet som låg rakt under
 * linsen hamnade under ramen. Bilden flyttas därför upp lika mycket som ramens mitt ligger över skärmens mitt
 * (`V2_VIDEO_TOP`), i SAMMA skala som förut; remsan längst ned som då saknar bild ligger bakom slutarraden.
 * ⛔ Ändras ramytans mått ändras de HÄR — bilden följer av dem. captureFrame mäter videons riktiga läge.
 */
const V2_FRAME_TOP = "(max(0.5rem, env(safe-area-inset-top)) + 5rem)";
const V2_FRAME_BOTTOM = "(max(1rem, env(safe-area-inset-bottom)) + 21.25rem)";
/** Hur långt ramens mitt ligger över skärmens mitt = remsan utan kamerabild längst ned. */
export const V2_VIDEO_GAP = `calc((${V2_FRAME_BOTTOM} - ${V2_FRAME_TOP}) / 2)`;
/** `top` för kamerabildens lager (negativt: bilden skjuts upp). */
export const V2_VIDEO_TOP = `calc((${V2_FRAME_TOP} - ${V2_FRAME_BOTTOM}) / 2)`;

const GLASS = "border border-white/[0.14] bg-[rgba(20,20,23,0.6)] backdrop-blur-[16px]";
const RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-holo-cyan";

export function ScannerV2Chrome(props: {
  onClose: () => void;
  /** Pärmen korten läggs i. null = ingen pärmväljare (gäst, eller listan inte laddad). */
  binderName: string | null;
  onBinder: () => void;
  torch: { supported: boolean; on: boolean; toggle: () => void };
  quota: { isPremium: boolean; remaining: number } | null;
  /** Flera kort: antal kort i omgången som animeras just nu. */
  bulkFound?: number | null;
  onUpgrade: () => void;
  /** Kortramen. Ritas bara i enkelläget (Auto / Ett kort). */
  frameRef: RefObject<HTMLDivElement | null>;
  showFrame: boolean;
  /** Hörnen turkosa (kortet är på plats) eller grå (Auto väntar på hela kortet). */
  frameOn: boolean;
  /** Auto håller på att trycka av: ringen runt slutaren fylls. */
  holding: boolean;
  /** Bilden togs nyss — ramen blinkar. */
  flash: boolean;
  zoom: Array<{ key: string; label: string; active: boolean; aria: string; onPick: () => void }>;
  status: { text: string; on: boolean; pulse: boolean } | null;
  notice?: string | null;
  scans: V2Scan[];
  landedIds: ReadonlySet<string>;
  pileRef: RefObject<HTMLSpanElement | null>;
  onOpen: (id: string) => void;
  onReview: () => void;
  modes: Array<{ key: string; label: string; active: boolean; locked?: boolean }>;
  onPickMode: (key: string) => void;
  onGallery: () => void;
  onCapture: () => void;
  onSettings: () => void;
  shutterDisabled: boolean;
  shutterCooling: boolean;
  /** Gratiskvoten slut: slutaren säljer i stället för att skanna. */
  outOfQuota: boolean;
}) {
  const t = useTranslations("Scanner");
  const corner = cn("absolute h-7 w-7 transition-colors duration-200", props.frameOn ? "border-holo-cyan" : "border-white/50");
  return (
    <>
      {/* Skuggor över kamerabilden: bara så mycket att text och knappar går att läsa mot ett ljust bord. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-10 h-36 bg-gradient-to-b from-[rgba(10,10,11,0.6)] to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[26rem] bg-gradient-to-t from-[rgba(10,10,11,0.82)] via-[rgba(10,10,11,0.5)] to-transparent" />
      {/* Kamerabildens underkant (bilden är uppskjuten, se V2_VIDEO_TOP) tonas ut i svart i stället för att sluta tvärt. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 h-24 bg-gradient-to-t from-black to-transparent" style={{ bottom: V2_VIDEO_GAP }} />

      {/* toppraden + kvotraden */}
      <div className="absolute inset-x-0 top-0 z-[40] flex flex-col gap-1.5 px-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between gap-2.5">
          <button type="button" onClick={props.onClose} aria-label={t("closeScanner")} className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink", GLASS, RING)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
          {props.binderName != null ? (
            <button type="button" onClick={props.onBinder} className={cn("flex h-11 min-w-0 items-center gap-1.5 rounded-full pl-4 pr-3 text-[15px] font-semibold text-ink", GLASS, RING)}>
              <span className="font-medium text-[#d4d4d8]">{t("v2To")}</span>
              <span className="truncate">{props.binderName}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          ) : (
            <span />
          )}
          {props.torch.supported ? (
            <button
              type="button"
              onClick={props.torch.toggle}
              aria-pressed={props.torch.on}
              aria-label={props.torch.on ? t("torchTurnOff") : t("torchTurnOn")}
              className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", GLASS, RING, props.torch.on ? "border-holo-cyan/55 text-holo-cyan" : "text-ink")}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill={props.torch.on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" />
              </svg>
            </button>
          ) : (
            <span className="h-11 w-11 shrink-0" aria-hidden="true" />
          )}
        </div>
        {props.quota &&
          (props.quota.isPremium ? (
            <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-[#d4d4d8]">
              <span className="rounded-md bg-ink px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-[#0a0a0b]">{t("pro")}</span>
              {t("scansUnlimited")}
            </p>
          ) : (
            <button type="button" onClick={props.onUpgrade} className="mx-auto flex h-6 items-center justify-center gap-1.5 text-xs font-medium text-[#d4d4d8]">
              <span className="rounded-md bg-holo-cyan/20 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide text-holo-cyan">{t("free")}</span>
              {props.quota.remaining > 0 ? t("scansLeft", { count: props.quota.remaining }) : t("limitBadge")}
            </button>
          ))}
      </div>

      {/* ramen + zoompillen: ytan mellan toppen och bottendelen */}
      <div
        className="pointer-events-none absolute inset-x-0 z-30 flex items-center justify-center"
        style={{ top: `calc${V2_FRAME_TOP}`, bottom: `calc${V2_FRAME_BOTTOM}` }}
      >
        {props.showFrame && (
          <div ref={props.frameRef} aria-hidden="true" className="relative aspect-[5/7] h-[min(100%,92.6vw,28rem)]">
            <span className={cn(corner, "left-0 top-0 rounded-tl-[18px] border-l-[3px] border-t-[3px]")} />
            <span className={cn(corner, "right-0 top-0 rounded-tr-[18px] border-r-[3px] border-t-[3px]")} />
            <span className={cn(corner, "bottom-0 left-0 rounded-bl-[18px] border-b-[3px] border-l-[3px]")} />
            <span className={cn(corner, "bottom-0 right-0 rounded-br-[18px] border-b-[3px] border-r-[3px]")} />
            {props.flash && <span className="absolute inset-0 animate-[scanv2-flash_0.26s_ease-out_both] rounded-[18px] bg-white" />}
          </div>
        )}
        {props.zoom.length > 1 && (
          <div role="group" className={cn("pointer-events-auto absolute right-2.5 top-1/2 flex -translate-y-1/2 flex-col gap-0.5 rounded-[26px] p-1", GLASS)}>
            {props.zoom.map((z) => (
              <button
                key={z.key}
                type="button"
                onClick={z.onPick}
                aria-label={z.aria}
                aria-pressed={z.active}
                className={cn("flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold tabular-nums", z.active ? "bg-white text-black" : "text-ink")}
              >
                {z.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* bottendelen */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col px-3 pb-[calc(max(1rem,env(safe-area-inset-bottom))+2rem)]">
        {props.notice && (
          <p className="mx-auto mb-2 rounded-full bg-black/70 px-3 py-1 text-center text-[11px] font-medium text-ink-muted ring-1 ring-white/15">{props.notice}</p>
        )}
        <div className="mb-2 flex h-5 items-center justify-center">
          {props.status && <ScanStatusLine text={props.status.text} on={props.status.on} pulse={props.status.pulse} />}
        </div>
        <ScanSessionPanel scans={props.scans} landedIds={props.landedIds} pileRef={props.pileRef} onOpen={props.onOpen} onReview={props.onReview} bulkFound={props.bulkFound} />
        <div className="mb-2 mt-1.5">
          <ScanModeWords modes={props.modes} proLabel={t("pro")} onPick={props.onPickMode} />
        </div>
        <div className="flex items-center justify-between px-8">
          <button type="button" onClick={props.onGallery} aria-label={t("chooseFromDevice")} className={cn("flex h-[52px] w-[52px] items-center justify-center rounded-full text-ink", GLASS, RING)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="m3 16 5-5 4 4 3-3 6 6" />
              <circle cx="15.5" cy="8.5" r="1.5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={props.onCapture}
            disabled={props.shutterDisabled}
            aria-label={props.outOfQuota ? t("limitBadge") : t("takePhoto")}
            className={cn(
              "relative flex h-[76px] w-[76px] items-center justify-center rounded-full border-4 border-white transition-transform disabled:opacity-40",
              props.shutterCooling ? "scale-90" : "active:scale-90"
            )}
          >
            {props.holding && (
              <svg width="76" height="76" viewBox="0 0 76 76" aria-hidden="true" className="absolute -left-1 -top-1 -rotate-90">
                <circle cx="38" cy="38" r="36" fill="none" strokeWidth="4" strokeLinecap="round" strokeDasharray="227" className="animate-[scanv2-dash_0.24s_linear_both] stroke-holo-cyan" />
              </svg>
            )}
            <span className={cn("h-[58px] w-[58px] rounded-full", props.outOfQuota ? "bg-holo-cyan" : "bg-white")} />
          </button>
          <button type="button" onClick={props.onSettings} aria-label={t("scannerSettings")} className={cn("flex h-[52px] w-[52px] items-center justify-center rounded-full text-ink", GLASS, RING)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
              <circle cx="16" cy="7" r="2" />
              <circle cx="8" cy="17" r="2" />
            </svg>
          </button>
        </div>
      </div>
    </>
  );
}

/** Ordflikar i ett ark (skick): samma form som lägena, vänsterställda. */
function WordTabs(props: { items: Array<{ key: string; label: string }>; value: string; onPick: (key: string) => void }) {
  return (
    <div className="flex flex-wrap gap-x-5">
      {props.items.map((it) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={it.key === props.value}
          onClick={() => props.onPick(it.key)}
          className={cn("flex h-11 items-center text-[15px] font-semibold", it.key === props.value ? "text-ink" : "text-ink-muted")}
        >
          <span className={cn("border-b-2 pb-1", it.key === props.value ? "border-holo-cyan" : "border-transparent")}>{it.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Standardval-arkets innehåll — ritas inuti appens BottomSheet av skannersidan. */
export function ScanDefaultsBody(props: {
  conditions: Array<{ key: string; label: string }>;
  condition: string;
  onCondition: (key: string) => void;
  onGuide: () => void;
}) {
  const t = useTranslations("Scanner");
  return (
    <div className="flex flex-col">
      <p className="text-[13px] text-ink-muted">{t("condition")}</p>
      <WordTabs items={props.conditions} value={props.condition} onPick={props.onCondition} />
      <button type="button" onClick={props.onGuide} className="mt-2 flex h-[60px] items-center justify-between border-t border-white/10 text-left text-base font-medium text-ink">
        {t("scanGuideOpen")}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-ink-muted">
          <path d="m9 5 7 7-7 7" />
        </svg>
      </button>
    </div>
  );
}

/** Pärmväljarens innehåll — ritas inuti appens BottomSheet av skannersidan. */
export function ScanBinderBody(props: { binders: Array<{ id: string; name: string; count: number }>; value: string | null; onPick: (id: string) => void }) {
  const t = useTranslations("Scanner");
  return (
    <div className="flex flex-col">
      {props.binders.map((b) => (
        <button key={b.id} type="button" onClick={() => props.onPick(b.id)} className="flex h-[60px] items-center justify-between gap-3 border-b border-white/10 text-left last:border-b-0">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-base font-semibold text-ink">{b.name}</span>
            <span className="text-[13px] text-ink-muted">{t("v2Cards", { count: b.count })}</span>
          </span>
          {b.id === props.value && (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-holo-cyan">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
}

/**
 * ARKET I NYA SKANNERN — prototypens ark, i prototypens takt: glider upp och ned på 0,4 s med samma
 * kurva (cubic-bezier(.22,1,.36,1)), mörk yta #121214, 28 px rundning, handtag, rubrik 22 px.
 * ⛔ Alltid monterat: det är det som gör att arket också GLIDER NED när det stängs (ägaren 2026-11-28:
 * "actions that slide up and down aren't in the same pace that the prototypes have").
 * DRAS NED FÖR ATT STÄNGAS (ägaren 2026-11-28: kortarket gick bara att lämna med "Klar"): alla ark här, från
 * var som helst i arket när innehållet står högst upp. Ett drag i sidled (svepraden med liknande kort) rörs inte.
 * Egna lyssnare, inte Reacts — draget måste kunna stoppa webbläsarens egen studs.
 * ⛔ SAMMA RÖRELSE SOM GRANSKNINGENS PANEL (ägaren 2026-11-28: Pro-arket gled inte lika mjukt som rutnätet):
 * uppglidningen är en CSS-ANIMATION (`scanv2-sheet`), inte en övergång som startas av ett klassbyte. En animation
 * körs av kompositorn även medan sidan är upptagen med att montera arkets innehåll (köpknappen, priserna) — en
 * övergång som väntar på nästa bildruta hackar just då. Nedglidningen är en övergång på 0,3 s, som panelens.
 */
export function V2Sheet(props: { open: boolean; title: string; closeLabel: string; onClose: () => void; children: ReactNode; kicker?: string; /** Högt ark (sökningen): fältet ska ligga över tangentbordet. */ tall?: boolean; /** Arket ritar sitt eget huvud (kortarket): rubriken bara för skärmläsare. */ hideTitle?: boolean; /** Arket har textfält: det glider upp ovanför tangentbordet (säljflödets pris, text, egen frakt). */ keyboardLift?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // TANGENTBORDET LÄGGS OVANPÅ WEBBVYN i appen (Keyboard resize: none) — utan lyftet hamnar arkets
  // fält bakom det (ägaren 2026-11-30: annonstexten gick inte att se medan man skrev). Hela arket
  // glider upp lika mycket som tangentbordet är högt, i arkets egen kurva, och kapas mot skärmens
  // överkant så att huvudet aldrig åker ut. ⛔ Lyftet sitter på ett HÖLJE runt panelen: panelens egen
  // transform ägs av uppglidningen och draget.
  const kb = useKeyboardHeight(!!props.keyboardLift && props.open);
  useEffect(() => {
    if (kb <= 0) return;
    // När arket landat: fältet man skriver i ska synas i arkets rullyta (ett kapat ark rullar).
    const id = window.setTimeout(() => {
      const field = document.activeElement;
      const scroller = scrollRef.current;
      if (!(field instanceof HTMLElement) || !scroller || !scroller.contains(field)) return;
      const f = field.getBoundingClientRect();
      const s = scroller.getBoundingClientRect();
      if (f.bottom > s.bottom - 12) scroller.scrollTop += f.bottom - s.bottom + 12;
      else if (f.top < s.top + 12) scroller.scrollTop -= s.top + 12 - f.top;
    }, 320);
    return () => window.clearTimeout(id);
  }, [kb]);
  // Ryms innehållet utan att rulla får webbläsaren inte börja panorera lodrätt själv — då äger fingret arket
  // från första pixeln och draget följer mjukt (sidled släpps igenom för svepraden). Rullar det: som vanligt.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      el.style.touchAction = el.scrollHeight > el.clientHeight + 1 ? "" : "pan-x";
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, []);
  const closeRef = useRef(props.onClose);
  closeRef.current = props.onClose;
  /** Uppglidningen är klar: animationsklassen tas bort, annars vinner den över dragets transform. */
  const [entered, setEntered] = useState(false);
  // Öppnas arket igen ska inget från ett tidigare drag ligga kvar, och uppglidningen ska spelas på nytt.
  useEffect(() => {
    const panel = panelRef.current;
    if (props.open && panel) {
      panel.style.transition = "";
      panel.style.transform = "";
      panel.style.animation = "";
    }
    if (!props.open) {
      setEntered(false);
      // Stängt ark = tangentbordet ned: arket ligger kvar i sidan, så fältet hade annars behållit fokus.
      const field = document.activeElement;
      if (field instanceof HTMLElement && panel?.contains(field)) field.blur();
    }
  }, [props.open]);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastT = 0;
    let vy = 0;
    let state: "idle" | "pending" | "drag" = "idle";
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = lastY = e.touches[0].clientY;
      lastT = e.timeStamp;
      vy = 0;
      state = "pending";
    };
    const onMove = (e: TouchEvent) => {
      if (state === "idle") return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (state === "pending") {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || (scrollRef.current?.scrollTop ?? 0) > 0) {
          state = "idle";
          return;
        }
        state = "drag";
        panel.style.transition = "none";
        // Ett drag som börjar medan arket ännu glider upp: animationen får inte hålla fast panelen.
        panel.style.animation = "none";
      }
      e.preventDefault();
      vy = (t.clientY - lastY) / Math.max(1, e.timeStamp - lastT);
      lastY = t.clientY;
      lastT = e.timeStamp;
      panel.style.transform = `translateY(${Math.max(0, dy)}px)`;
    };
    const onEnd = () => {
      if (state !== "drag") {
        state = "idle";
        return;
      }
      state = "idle";
      panel.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
      if (shouldCloseSheet(Math.max(0, lastY - startY), vy)) {
        panel.style.transform = "translateY(101%)";
        closeRef.current();
        // Klassen håller arket nere när det är stängt; det egna värdet släpps när glidningen är klar.
        window.setTimeout(() => {
          panel.style.transition = "";
          panel.style.transform = "";
        }, 320);
      } else {
        panel.style.transform = "";
      }
    };
    panel.addEventListener("touchstart", onStart, { passive: true });
    panel.addEventListener("touchmove", onMove, { passive: false });
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onEnd);
    return () => {
      panel.removeEventListener("touchstart", onStart);
      panel.removeEventListener("touchmove", onMove);
      panel.removeEventListener("touchend", onEnd);
      panel.removeEventListener("touchcancel", onEnd);
    };
  }, []);
  return (
    <>
      <button
        type="button"
        aria-label={props.closeLabel}
        tabIndex={props.open ? 0 : -1}
        onClick={props.onClose}
        className={cn("absolute inset-0 z-[50] h-full w-full bg-black/55 transition-opacity duration-300", props.open ? "opacity-100" : "pointer-events-none opacity-0")}
      />
      <div
        className="pointer-events-none absolute inset-0 z-[51] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={kb > 0 ? { transform: `translate3d(0, ${-kb}px, 0)` } : undefined}
      >
      <div
        ref={panelRef}
        data-drag-surface
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        aria-hidden={!props.open}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) setEntered(true);
        }}
        className={cn(
          props.tall ? "h-[92%]" : "max-h-[92%]",
          "absolute inset-x-0 bottom-0 flex flex-col rounded-t-[28px] border-t border-white/[0.12] bg-[#121214] pt-2.5 text-ink",
          "will-change-transform",
          props.open
            ? ["pointer-events-auto", !entered && "animate-[scanv2-sheet_0.4s_cubic-bezier(0.22,1,0.36,1)_both]"]
            : "pointer-events-none translate-y-[101%] transition-transform duration-300 ease-in"
        )}
        // Lyft över tangentbordet: arket får aldrig bli högre än ytan som är kvar ovanför det.
        style={kb > 0 ? { [props.tall ? "height" : "maxHeight"]: `calc(100% - ${kb}px - env(safe-area-inset-top) - 12px)` } : undefined}
      >
        <button type="button" aria-label={props.closeLabel} tabIndex={props.open ? 0 : -1} onClick={props.onClose} className="mx-auto mb-1 flex h-7 w-[120px] shrink-0 touch-none items-center justify-center">
          <span className="h-[5px] w-[38px] rounded-full bg-white/[0.28]" />
        </button>
        <div ref={scrollRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 [scrollbar-width:none]", kb > 0 ? "pb-4" : "pb-[max(2.125rem,env(safe-area-inset-bottom))]")}>
          {props.kicker && <div className="text-[13px] text-ink-muted">{props.kicker}</div>}
          {!props.hideTitle && <div className="text-[22px] font-bold tracking-tight">{props.title}</div>}
          <div className={props.hideTitle ? "mt-1" : "mt-3"}>{props.children}</div>
        </div>
      </div>
      </div>
    </>
  );
}
