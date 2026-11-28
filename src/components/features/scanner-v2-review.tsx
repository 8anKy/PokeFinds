"use client";

/**
 * GRANSKNINGEN I NYA SKANNERN — som prototypen (brädorna 3b och 3f, ägarens val 2026-11-28):
 *  · en panel som glider upp över kameran: "Granska N kort · läggs i <pärm>", summan stort, sortering som ord
 *  · korten i ett RUTNÄT (tre i bredd): bild, namn, pris, skick/antal
 *  · det som behöver kollas ligger GRÅTT i rutnätet ("Välj kort · Osäker träff", "Okänt kort · Sök")
 *  · tryck på ett grått kort ⇒ arket "Vilket kort är det?": din bild till vänster, en SVEPRAD med liknande
 *    kort bredvid, TRYCK PÅ KORTET för att välja (ingen bekräfta-knapp), sedan direkt nästa osäkra kort;
 *    raden slutar med "Sök kortet · Inget av dem"
 *  · "Sälj på Tradera" + den vita "Lägg till N kort" längst ned
 *
 * ⛔ Osäkra kort som inte valts läggs INTE till (knappen räknar bara de klara) — skannersidans addAll tar
 * redan bara träffar. ⛔ Ingen hjälptext i arket (ägaren: "too much text"): rubriken och korten bär det.
 */
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { shouldCloseSheet } from "@/lib/sheet-drag";
import { SCAN_HIT_ORE, scanPrice } from "@/components/features/scanner-v2";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";

export interface ReviewCandidate {
  key: string;
  imageUrl: string | null;
  name: string;
  /** "#066 · Delta Reign" */
  meta: string;
  value: number | null;
}

export interface ReviewScan {
  id: string;
  status: "identifying" | "matched" | "choose" | "nomatch" | "error";
  captured: string;
  match: { name: string; imageUrl: string | null; estimatedValue: number | null } | null;
  quantity: number;
  /** Kort etikett under priset: "NM", "NM · 2 st", "PSA 10". */
  tags: string;
  errorMessage?: string;
  /** Liknande kort att välja mellan (osäker träff, eller "Fel kort?" på en träff). */
  options: ReviewCandidate[];
  /** "#066 · Delta Reign" — kortarkets rad under namnet. */
  meta?: string;
  condition?: string;
  gradingCompany?: string;
  grade?: string;
  /** Kortet har en produktsida ("Visa produkt"). */
  hasProduct?: boolean;
  /** Värdet är räknat ur NM-priset för ett annat skick ⇒ märks "Uppskattat". */
  estimated?: boolean;
}

export interface ReviewPatch {
  condition?: string;
  quantity?: number;
  gradingCompany?: string;
  grade?: string;
}

const GREY = "grayscale brightness-[0.55]";

export function ScanReviewV2(props: {
  scans: ReviewScan[];
  /** Pärmens namn i rubrikraden. null = ingen pärm att visa (gäst). */
  binderName: string | null;
  onBinder: () => void;
  adding: boolean;
  /** Antal tillagda när sparandet är klart, annars null. */
  addedCount: number | null;
  onBack: () => void;
  /** Kortarket: skickens ordflikar, graderingsbolagen och betygen ett bolag sätter. */
  conditions: Array<{ key: string; label: string }>;
  issuers: readonly string[];
  gradesFor: (company: string) => readonly string[];
  onPatch: (id: string, patch: ReviewPatch) => void;
  onRemove: (id: string) => void;
  onProduct: (id: string) => void;
  onSearch: (id: string) => void;
  onChoose: (id: string, key: string) => void;
  onAddAll: () => void;
  onSellAll: () => void;
  onScanMore: () => void;
  onClose: () => void;
  /** "Visa samlingen" på klart-skärmen. */
  onViewCollection: () => void;
}) {
  const t = useTranslations("Scanner");
  const { scans } = props;
  const [sort, setSort] = useState<"recent" | "value">("recent");
  const [pickId, setPickId] = useState<string | null>(null);
  /** Kortarket (tryck på ett klart kort i rutnätet). */
  const [cardId, setCardId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Uppglidningen är klar: animationsklassen tas bort, annars vinner den över dragets transform. */
  const [entered, setEntered] = useState(false);
  const backRef = useRef(props.onBack);
  backRef.current = props.onBack;

  // DRA NED FÖR ATT LÄMNA (ägaren 2026-11-28): från handtaget/rubriken alltid, från rutnätet när det står
  // högst upp. Egna lyssnare (inte Reacts): draget måste kunna stoppa webbläsarens egen studs.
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
        const inScroller = scrollRef.current?.contains(e.target as Node) ?? false;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || (inScroller && (scrollRef.current?.scrollTop ?? 0) > 0)) {
          state = "idle";
          return;
        }
        state = "drag";
        panel.style.transition = "none";
      }
      e.preventDefault();
      const dt = Math.max(1, e.timeStamp - lastT);
      vy = (t.clientY - lastY) / dt;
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
      const dy = Math.max(0, lastY - startY);
      panel.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
      if (shouldCloseSheet(dy, vy)) {
        panel.style.transform = "translateY(101%)";
        window.setTimeout(() => backRef.current(), 260);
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

  const matched = scans.filter((s) => s.status === "matched" && s.match);
  const count = matched.reduce((n, s) => n + s.quantity, 0);
  const total = matched.reduce((sum, s) => sum + (s.match?.estimatedValue ?? 0) * s.quantity, 0);
  const pending = scans.filter((s) => s.status === "choose" || s.status === "nomatch" || s.status === "error");
  const uncertain = scans.filter((s) => s.status === "choose");

  const ordered = useMemo(() => {
    const list = [...scans].reverse();
    if (sort === "value") {
      const val = (s: ReviewScan) => (s.status === "matched" ? (s.match?.estimatedValue ?? 0) * s.quantity : -1);
      list.sort((a, b) => val(b) - val(a));
    } else {
      // Det som ska kollas först, sedan senast skannat överst.
      list.sort((a, b) => Number(b.status !== "matched" && b.status !== "identifying") - Number(a.status !== "matched" && a.status !== "identifying"));
    }
    return list;
  }, [scans, sort]);

  const current = pickId ? scans.find((s) => s.id === pickId && s.options.length > 0 && (s.status === "choose" || s.status === "matched")) ?? null : null;
  const card = cardId ? scans.find((s) => s.id === cardId && s.status === "matched" && s.match) ?? null : null;
  const cardShownRef = useRef<ReviewScan | null>(null);
  if (card) cardShownRef.current = card;
  const cardShown = card ?? cardShownRef.current;
  // Arket visar det senast öppnade kortet även medan det glider ned.
  const shownRef = useRef<ReviewScan | null>(null);
  if (current) shownRef.current = current;
  const shown = current ?? shownRef.current;

  useEffect(() => {
    if (pickId && railRef.current) railRef.current.scrollLeft = 0;
  }, [pickId]);

  const choose = (scan: ReviewScan, key: string) => {
    if (picked) return;
    setPicked(key);
    // Bocken syns en kort stund på det valda kortet, sedan nästa osäkra kort — eller stäng efter det sista.
    window.setTimeout(() => {
      // Nästa osäkra kort direkt — men bara när det var ett osäkert kort man löste ("Fel kort?" stänger).
      const next = scan.status === "choose" ? (uncertain.find((s) => s.id !== scan.id) ?? null) : null;
      props.onChoose(scan.id, key);
      setPicked(null);
      setPickId(next ? next.id : null);
    }, 430);
  };

  const back = () => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(props.onBack, 300);
  };

  /**
   * LÄGG TILL I SAMLINGEN — "BUNTEN" (ägarens val på canvas 2026-11-28, L-A): korten i rutnätet flyger ihop till
   * en bunt mitt i panelen, en turkos bock landar på den med summan som räknar upp ("+2 825 kr · till Min
   * samling"), bunten faller undan och klart-skärmen tar över.
   * ⛔ Animationen FÖLJER DET RIKTIGA SPARANDET: den startar när sparandet faktiskt börjat (`adding` — gästen
   * får kontoarket i stället), bocken visas först när svaret kommit, och summan visas bara när ALLA kort sparades
   * (annars antalet — sidan visar dessutom sitt felbesked). Sparades inget alls blir det ingen bock.
   */
  type AddPhase = "idle" | "gather" | "plate" | "out" | "done";
  const [addPhase, setAddPhase] = useState<AddPhase>(props.addedCount !== null ? "done" : "idle");
  const [fly, setFly] = useState<Record<string, { dx: number; dy: number; r: number; d: number; far: boolean }>>({});
  const [plateTop, setPlateTop] = useState(196);
  const [shownValue, setShownValue] = useState(0);
  // `items` = antal POSTER som sparas (servern svarar per post), `count` = antal kort (en post kan vara 2 st).
  const addSnap = useRef({ items: 0, count: 0, total: 0, at: 0 });
  const gridRef = useRef<HTMLDivElement>(null);
  const liveTotals = useRef({ items: 0, count: 0, total: 0 });
  liveTotals.current = { items: matched.length, count, total };
  const { adding, addedCount } = props;

  // Sparandet har börjat ⇒ mät var korten ligger och låt dem flyga ihop.
  useEffect(() => {
    if (!adding || addPhase !== "idle") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const scroller = scrollRef.current;
    const panel = panelRef.current;
    const grid = gridRef.current;
    if (!scroller || !panel || !grid) return;
    const box = scroller.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + Math.min(box.height * 0.42, 250);
    const next: typeof fly = {};
    let i = 0;
    for (const el of Array.from(grid.querySelectorAll<HTMLElement>("[data-add-card]"))) {
      const b = el.getBoundingClientRect();
      const far = b.bottom < box.top - 40 || b.top > box.bottom + 40;
      next[el.dataset.addCard ?? ""] = {
        dx: Math.round(cx - (b.left + b.width / 2)),
        dy: Math.round(cy - (b.top + b.height / 2)),
        r: ((i % 9) - 4) * 3,
        d: Math.min(i, 12) * 0.06,
        far,
      };
      if (!far) i++;
    }
    addSnap.current = { ...liveTotals.current, at: Date.now() };
    setFly(next);
    setPlateTop(Math.round(cy - panel.getBoundingClientRect().top - 104));
    setShownValue(0);
    setAddPhase("gather");
  }, [adding, addPhase]);

  // Svaret har kommit ⇒ bocken (tidigast när bunten hunnit samlas). Inget sparat ⇒ ingen bock.
  useEffect(() => {
    if (addPhase !== "gather" || addedCount === null) return;
    if (addedCount === 0) {
      setAddPhase("done");
      return;
    }
    const wait = Math.max(0, 1030 - (Date.now() - addSnap.current.at));
    const id = window.setTimeout(() => setAddPhase("plate"), wait);
    return () => window.clearTimeout(id);
  }, [addPhase, addedCount]);

  useEffect(() => {
    if (addPhase === "plate") {
      const target = addSnap.current.total;
      const started = performance.now();
      let raf = requestAnimationFrame(function step(now: number) {
        const k = Math.min(1, (now - started) / 650);
        setShownValue(Math.round(target * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(step);
      });
      const id = window.setTimeout(() => setAddPhase("out"), 1450);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(id);
      };
    }
    if (addPhase === "out") {
      const id = window.setTimeout(() => setAddPhase("done"), 480);
      return () => window.clearTimeout(id);
    }
  }, [addPhase]);

  const animating = addPhase === "gather" || addPhase === "plate" || addPhase === "out";
  const allAdded = addedCount !== null && addedCount > 0 && addedCount === addSnap.current.items;
  // Alla poster sparade ⇒ antalet KORT (med antal per post); annars det servern faktiskt sparade.
  const addedCards = allAdded ? addSnap.current.count : (addedCount ?? 0);
  const binder = props.binderName ?? t("v2Collection");
  const done = addedCount !== null && !animating;
  const words = (key: "recent" | "value", label: string) => (
    <button type="button" aria-pressed={sort === key} onClick={() => setSort(key)} className={cn("flex h-11 items-center text-sm font-semibold", sort === key ? "text-ink" : "text-ink-muted")}>
      <span className={cn("border-b-2 pb-1", sort === key ? "border-holo-cyan" : "border-transparent")}>{label}</span>
    </button>
  );

  return (
    <div className="absolute inset-0 z-10 overflow-hidden bg-black/55">
      <div
        ref={panelRef}
        data-drag-surface
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) setEntered(true);
        }}
        className={cn(
          "absolute inset-x-0 bottom-0 top-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)] flex flex-col rounded-t-[28px] border-t border-white/[0.12] bg-[#0b0b0d] text-ink",
          closing ? "translate-y-[101%] transition-transform duration-300 ease-in" : !entered && "animate-[scanv2-sheet_0.4s_cubic-bezier(0.22,1,0.36,1)_both]"
        )}
      >
        <button type="button" onClick={back} aria-label={t("backToCamera")} className="mx-auto flex h-7 w-[120px] shrink-0 items-center justify-center">
          <span className="h-[5px] w-[38px] rounded-full bg-white/[0.28]" />
        </button>

        {done ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center">
            <span className="flex h-24 w-24 animate-[scanv2-pop_0.3s_cubic-bezier(.3,1.3,.5,1)_both] items-center justify-center rounded-full bg-holo-cyan text-[#04201c]">
              <svg width="50" height="50" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
            <div className="flex flex-col gap-1.5">
              <p className="text-2xl font-bold tracking-tight">{t("v2AddedTitle", { count: addedCards })}</p>
              {allAdded && addSnap.current.total > 0 && (
                <p className="text-[15px] text-[#d4d4d8]">{t("v2AddedLine", { value: scanPrice(addSnap.current.total), binder })}</p>
              )}
            </div>
            <div className="mt-2 flex w-full flex-col gap-2.5">
              <button type="button" onClick={props.onScanMore} className="h-[54px] rounded-full bg-ink text-base font-semibold text-[#0a0a0b]">
                {t("v2ScanMore")}
              </button>
              <button type="button" onClick={props.onViewCollection} className="h-[52px] rounded-full border border-white/10 bg-white/[0.08] text-[15px] font-semibold text-ink">
                {t("v2ViewCollection")}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className={cn("flex shrink-0 items-end justify-between gap-3 px-5 pt-0.5 transition-opacity duration-200", animating && "pointer-events-none opacity-0")}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <button type="button" onClick={props.onBinder} disabled={props.binderName == null} className="truncate text-left text-[13px] text-ink-muted">
                  {props.binderName != null ? t("v2ReviewKicker", { count, binder: props.binderName }) : t("v2Cards", { count })}
                </button>
                <span className="text-[30px] font-bold leading-[1.1] tracking-tight tabular-nums">{scanPrice(total)}</span>
              </div>
              <div className="flex shrink-0 gap-3.5">
                {words("recent", t("v2SortRecent"))}
                {words("value", t("v2SortValue"))}
              </div>
            </div>

            <div ref={scrollRef} className={cn("flex-1 overscroll-contain px-5 pb-36 pt-1 [scrollbar-width:none]", animating ? "pointer-events-none overflow-hidden" : "overflow-y-auto")}>
              {pending.length > 0 && (
                <p className={cn("mb-2.5 mt-2 flex items-center gap-2 text-sm text-[#d4d4d8] transition-opacity duration-200", animating && "opacity-0")}>
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-holo-cyan" />
                  {t("v2ToCheck", { count: pending.length })}
                </p>
              )}
              <div ref={gridRef} className="mt-1.5 grid grid-cols-3 gap-x-2.5 gap-y-[18px]">
                {ordered.map((s) => {
                  const grey = s.status !== "matched";
                  const f = animating && !grey ? fly[s.id] : undefined;
                  const label = cn("transition-opacity duration-200", animating && "opacity-0");
                  const value = s.match?.estimatedValue != null ? s.match.estimatedValue * s.quantity : null;
                  const onTap =
                    s.status === "matched" ? () => setCardId(s.id) : s.status === "choose" ? () => setPickId(s.id) : s.status === "identifying" ? undefined : () => props.onSearch(s.id);
                  return (
                    <button key={s.id} type="button" onClick={onTap} className={cn("flex flex-col gap-[5px] text-left", animating && grey && "opacity-20 transition-opacity duration-200")}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={(s.status === "matched" ? s.match?.imageUrl : null) ?? s.captured}
                        alt=""
                        data-add-card={grey ? undefined : s.id}
                        style={
                          f && !f.far
                            ? ({ "--dx": `${f.dx}px`, "--dy": `${f.dy}px`, "--r": `${f.r}deg`, animationDelay: addPhase === "out" ? "0s" : `${f.d}s` } as CSSProperties)
                            : undefined
                        }
                        className={cn(
                          "block aspect-[63/88] w-full rounded-md bg-[#1d1d21] object-cover",
                          grey && GREY,
                          s.status === "identifying" && "animate-pulse",
                          f && !f.far && "relative z-[5] shadow-[0_10px_24px_-8px_rgba(0,0,0,0.8)] transition-[filter] duration-300",
                          f && !f.far && (addPhase === "out" ? "animate-[scanv2-stackout_0.45s_cubic-bezier(.5,0,.8,.5)_both]" : "animate-[scanv2-gather_0.5s_cubic-bezier(.3,1.2,.5,1)_both]"),
                          f && !f.far && addPhase === "plate" && "brightness-[0.42]",
                          f?.far && "opacity-0 transition-opacity duration-200"
                        )}
                      />
                      <span className={cn("w-full truncate text-xs text-ink-muted", label)}>
                        {s.status === "matched" ? s.match?.name : s.status === "choose" ? (s.options[0]?.name ?? t("whichCard")) : s.status === "identifying" ? t("identifying") : t("v2Unknown")}
                      </span>
                      <span className={cn("-mt-0.5 text-[15px] font-semibold tabular-nums", label, s.status === "matched" && value != null && value >= SCAN_HIT_ORE ? "text-holo-cyan" : grey ? "text-[#d4d4d8]" : "text-ink")}>
                        {s.status === "matched" ? (value != null ? scanPrice(value) : "–") : s.status === "choose" ? t("v2Pick") : s.status === "identifying" ? " " : t("v2Search")}
                      </span>
                      <span className={cn("-mt-0.5 text-xs text-ink-muted", label)}>
                        {s.status === "matched" ? s.tags : s.status === "choose" ? t("v2UncertainShort") : s.status === "identifying" ? " " : (s.errorMessage ?? t("noMatch"))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {(addPhase === "plate" || addPhase === "out") && (
              <div
                aria-hidden="true"
                style={{ top: plateTop }}
                className={cn("pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center gap-3", addPhase === "out" && "animate-[scanv2-plateout_0.4s_ease-in_both]")}
              >
                <span className="flex h-24 w-24 animate-[scanv2-pop_0.3s_cubic-bezier(.3,1.3,.5,1)_both] items-center justify-center rounded-full bg-holo-cyan text-[#04201c] shadow-[0_14px_40px_-8px_rgba(45,212,191,0.6)]">
                  <svg width="50" height="50" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums [text-shadow:0_2px_14px_rgba(0,0,0,0.9)]">
                  {allAdded && addSnap.current.total > 0 ? `+${scanPrice(shownValue)}` : t("v2Cards", { count: addedCards })}
                </span>
                <span className="text-[15px] font-semibold [text-shadow:0_2px_10px_rgba(0,0,0,0.9)]">{t("v2AddedTo", { binder })}</span>
              </div>
            )}

            <div className={cn("absolute inset-x-0 bottom-0 flex gap-2.5 bg-gradient-to-t from-[#0b0b0d] from-60% to-transparent px-4 pb-[max(2.125rem,env(safe-area-inset-bottom))] pt-7 transition-opacity duration-200", animating && "pointer-events-none opacity-0")}>
              <button type="button" onClick={props.onSellAll} disabled={count === 0} className="h-[52px] shrink-0 whitespace-nowrap rounded-full border border-white/[0.12] bg-[rgba(40,40,45,0.9)] px-[18px] text-[15px] font-semibold text-ink disabled:opacity-50">
                {t("v2Sell")}
              </button>
              <button type="button" onClick={props.onAddAll} disabled={count === 0 || props.adding} className="h-[52px] flex-1 whitespace-nowrap rounded-full bg-ink text-base font-semibold text-[#0a0a0b] disabled:opacity-60">
                {count > 0 ? t("v2AddCards", { count }) : t("v2NothingToAdd")}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Vilket kort är det? Din bild till vänster, sveprad med liknande kort, tryck på kortet. */}
      <V2Sheet
        open={current != null}
        title={t("whichCard")}
        closeLabel={t("close")}
        onClose={() => setPickId(null)}
        kicker={current?.status === "matched" ? undefined : uncertain.length > 1 ? t("v2UncertainLeft", { count: uncertain.length }) : t("v2UncertainShort")}
      >
        {shown && (
          <>
            <p className="text-[13px] text-ink-muted">{t("v2Similar", { count: shown.options.length })}</p>
            <div className="mt-2 flex gap-3">
              <div className="flex w-[150px] shrink-0 flex-col gap-[3px]">
                <span className="relative block aspect-[63/88] w-full overflow-hidden rounded-[10px] bg-[#2c2c30]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={shown.captured} alt="" className="absolute inset-0 h-full w-full object-cover" />
                </span>
                <span className="mt-1.5 text-[15px] font-semibold">{t("yourImage")}</span>
              </div>
              <div ref={railRef} className="-mr-5 flex min-w-0 flex-1 snap-x snap-mandatory gap-2.5 overflow-x-auto pr-5 [scrollbar-width:none]">
                {shown.options.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => choose(shown, o.key)}
                    className={cn("flex w-[150px] shrink-0 snap-start flex-col gap-[3px] text-left transition-opacity duration-200", picked && picked !== o.key ? "opacity-35" : "opacity-100")}
                  >
                    <span className="relative block w-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={o.imageUrl ?? shown.captured} alt="" className={cn("block aspect-[63/88] w-full rounded-[10px] bg-[#1d1d21] object-cover transition-[filter] duration-200", picked === o.key && "brightness-[0.55]")} />
                      {picked === o.key && (
                        <span aria-hidden="true" className="absolute left-1/2 top-1/2 -ml-8 -mt-8 flex h-16 w-16 animate-[scanv2-pop_0.3s_cubic-bezier(.3,1.3,.5,1)_both] items-center justify-center rounded-full bg-holo-cyan text-[#04201c]">
                          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m5 12.5 4.5 4.5L19 7.5" />
                          </svg>
                        </span>
                      )}
                    </span>
                    <span className="mt-1.5 truncate text-[15px] font-semibold">{o.name}</span>
                    <span className="truncate text-[13px] leading-[1.3] text-ink-muted">
                      {o.meta}
                      {o.value != null ? ` · ${scanPrice(o.value)}` : ""}
                    </span>
                  </button>
                ))}
                <button type="button" onClick={() => { setPickId(null); props.onSearch(shown.id); }} className="flex w-[150px] shrink-0 snap-start flex-col gap-[3px] text-left">
                  <span className="flex aspect-[63/88] w-full flex-col items-center justify-center gap-2.5 rounded-[10px] bg-[rgba(40,40,45,0.9)] text-[#d4d4d8]">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                    <span className="text-[15px] font-semibold">{t("v2SearchCard")}</span>
                  </span>
                  <span className="mt-1.5 text-[15px] font-semibold">{t("v2NoneOfThem")}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </V2Sheet>

      {/* KORTARKET (prototypen): din bild · din träff · namn · pris, skick, antal, gradering, åtgärder. */}
      <V2Sheet open={card != null} title={cardShown?.match?.name ?? ""} closeLabel={t("close")} onClose={() => setCardId(null)} hideTitle>
        {cardShown && cardShown.match && (
          <CardSheetBody
            scan={cardShown}
            conditions={props.conditions}
            issuers={props.issuers}
            gradesFor={props.gradesFor}
            onPatch={(patch) => props.onPatch(cardShown.id, patch)}
            onWrong={() => {
              setCardId(null);
              if (cardShown.options.length > 1) setPickId(cardShown.id);
              else props.onSearch(cardShown.id);
            }}
            onProduct={() => props.onProduct(cardShown.id)}
            onRemove={() => {
              setCardId(null);
              props.onRemove(cardShown.id);
            }}
            onDone={() => setCardId(null)}
          />
        )}
      </V2Sheet>
    </div>
  );
}

function Words(props: { items: Array<{ key: string; label: string }>; value: string; onPick: (key: string) => void; spread?: boolean }) {
  return (
    <div className={cn("flex", props.spread ? "justify-between" : "flex-wrap gap-x-[18px]")}>
      {props.items.map((it) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={it.key === props.value}
          onClick={() => props.onPick(it.key)}
          className={cn("flex h-11 min-w-8 items-center justify-center text-[15px] font-semibold", it.key === props.value ? "text-ink" : "text-ink-muted")}
        >
          <span className={cn("border-b-2 pb-[5px]", it.key === props.value ? "border-holo-cyan" : "border-transparent")}>{it.label}</span>
        </button>
      ))}
    </div>
  );
}

function CardSheetBody(props: {
  scan: ReviewScan;
  conditions: Array<{ key: string; label: string }>;
  issuers: readonly string[];
  gradesFor: (company: string) => readonly string[];
  onPatch: (patch: ReviewPatch) => void;
  onWrong: () => void;
  onProduct: () => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("Scanner");
  const { scan } = props;
  const m = scan.match;
  if (!m) return null;
  const company = scan.gradingCompany ?? "";
  const value = m.estimatedValue != null ? m.estimatedValue * scan.quantity : null;
  const round = "flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.08] disabled:opacity-40";
  const soft = "h-[52px] flex-1 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.08] text-[15px] font-semibold disabled:opacity-40";
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5">
        <div className="flex shrink-0 flex-col items-center gap-1">
          <span className="relative block h-[78px] w-14 overflow-hidden rounded-[5px] bg-[#2c2c30]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={scan.captured} alt="" className="absolute inset-0 h-full w-full object-cover" />
          </span>
          <span className="text-[11px] text-ink-muted">{t("yourImage")}</span>
        </div>
        <div className="mr-1 flex shrink-0 flex-col items-center gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={m.imageUrl ?? scan.captured} alt="" className="block h-[78px] w-14 rounded-[5px] object-cover" />
          <span className="text-[11px] text-ink-muted">{t("v2YourHit")}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-1.5">
          <div className="truncate text-xl font-bold tracking-tight">{m.name}</div>
          <div className="truncate text-[13px] text-ink-muted">{scan.meta}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-[3px] pt-1.5">
          <div className="text-xl font-bold tabular-nums">{value != null ? scanPrice(value) : "–"}</div>
          {scan.estimated && <div className="text-[13px] text-ink-muted">{t("v2Estimated")}</div>}
        </div>
      </div>

      <div className="mt-[18px] text-[13px] text-ink-muted">{t("condition")}</div>
      <Words spread items={props.conditions} value={scan.condition ?? ""} onPick={(key) => props.onPatch({ condition: key })} />

      <div className="mt-2 flex h-14 items-center justify-between border-t border-[#232327]">
        <div className="text-base font-medium">{t("v2Qty")}</div>
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label={t("v2QtyLess")} disabled={scan.quantity <= 1} onClick={() => props.onPatch({ quantity: Math.max(1, scan.quantity - 1) })} className={round}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M5 12h14" />
            </svg>
          </button>
          <div className="min-w-[30px] text-center text-lg font-bold tabular-nums">{scan.quantity}</div>
          <button type="button" aria-label={t("v2QtyMore")} disabled={scan.quantity >= 99} onClick={() => props.onPatch({ quantity: Math.min(99, scan.quantity + 1) })} className={round}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      </div>

      <div className="border-t border-[#232327] pt-3">
        <div className="text-[13px] text-ink-muted">{t("v2Grading")}</div>
        <Words
          items={[{ key: "", label: t("v2Ungraded") }, ...props.issuers.map((c) => ({ key: c, label: c }))]}
          value={company}
          onPick={(key) => props.onPatch({ gradingCompany: key })}
        />
        {company && (
          <>
            <Words items={props.gradesFor(company).map((g) => ({ key: g, label: g }))} value={scan.grade ?? ""} onPick={(key) => props.onPatch({ grade: key })} />
            <p className="mt-0.5 text-[13px] leading-[1.4] text-ink-muted">{t("v2GradedNote")}</p>
          </>
        )}
      </div>

      <div className="mt-4 flex gap-2.5">
        <button type="button" onClick={props.onWrong} className={soft}>
          {t("v2WrongCard")}
        </button>
        <button type="button" onClick={props.onProduct} disabled={!scan.hasProduct} className={soft}>
          {t("v2ShowProduct")}
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between">
        <button type="button" onClick={props.onRemove} className="h-12 text-[15px] font-medium text-[#d4d4d8]">
          {t("v2RemoveScan")}
        </button>
        <button type="button" onClick={props.onDone} className="h-12 rounded-3xl bg-ink px-[26px] text-base font-semibold text-[#0a0a0b]">
          {t("done")}
        </button>
      </div>
    </div>
  );
}
