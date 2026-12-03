"use client";

/**
 * SÄLJFLÖDET (ägarens design på canvas 2026-11-29, tavlorna M · M2 · M3 · M4 + F1–F3).
 *
 *   "Sälj på Tradera" tar med ALLA korten
 *   → arket "Hur vill du sälja dem?" (Var för sig · Tillsammans · Blanda)
 *   → Blanda: "Vilka säljs ihop?" — en rad per annons, korten DRAS mellan raderna
 *   → listan: bocka av, pris, Köp nu/Auktion PER annons, skick, bilder, text, egen frakt
 *   → "Lägg upp N annonser" lägger upp alla i tur och ordning → "N annonser uppe".
 *
 * Bakåt är ALLTID ett steg (pilen eller ett svep från vänsterkanten): listan →
 * "Vilka säljs ihop?" → granskningen. Det man ställt in ligger kvar på vägen.
 *
 * SAMMA FLÖDE FRÅN SAMLINGEN (`source="collection"`, tavlorna S1–S4, 2026-11-30): korten finns
 * redan som poster och har inget foto ("Ta bild" tills annonsen har ett), och ett kort man äger
 * flera av får ordet "1 av 3 ex" → arket "Vilka exemplar?" (flera bockade = EN annons, "2 × Eevee").
 *
 * ⛔ INGENTING LÄGGS I SAMLINGEN AV ATT MAN TITTAR. Posten skapas per kort när annonsen
 * faktiskt läggs upp (`ensureCollectionItemId`), precis som i gamla säljarket.
 * ⛔ Den rena delen (vilka kort hör till vilken annons) bor i lib/sell-flow.ts och är
 * testad där. Stilarna är prototypens egna värden, ord för ord (`sx`), så vyn ser ut
 * som tavlorna — inte som en tolkning av dem.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { apiFetch } from "@/lib/client-api";
import { hapticImpact, hapticTick } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";
import { dataUrlToBlob, readAsDataUrl, type SellCopy, type SellItem } from "@/components/features/sell-sheet";
import { formatDate } from "@/lib/format";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import {
  AUCTION_DURATIONS,
  DEFAULT_AUCTION_DURATION,
  DEFAULT_PACKAGE_SIZE,
  DEFAULT_VAT_RATE,
  GRADES,
  GRADING_ISSUERS,
  PACKAGE_SIZE_KEYS,
  VAT_RATES,
  applyPricePercent,
  cheapestShippingKr,
  conditionOptionsFor,
  gradeToCondition,
  gradingLabel,
  vatShareKr,
  type ListingType,
  type PackageSize,
} from "@/lib/tradera-listing-options";
import { optionsForPackage, type ShippingOption } from "@/lib/tradera-shipping";
import { CONDITION_LABELS, LANGUAGE_LABELS } from "@/lib/collection-labels";
import { EDGE_ZONE_PX, resolveBackSwipe } from "@/lib/swipe-gesture";
import { frameListingImage } from "@/lib/listing-frame";
import { pageMotionTransition, restoreUnderlayScroll, swipeSettleDuration, underlayDimOpacity, underlayShiftPercent } from "@/lib/page-motion";
import { cloneSwipeShell, mountShellCopy } from "@/components/layout/route-swipe-snapshot";
import {
  listingId,
  listingValueKr,
  listingsFromGroups,
  moveCard,
  separateGroups,
  sortGroupsByValue,
  splitGroup,
  type SellListing,
} from "@/lib/sell-flow";

// ---------- prototypens stilar, ord för ord ----------
const sxCache = new Map<string, CSSProperties>();
/** "font-size: 13px; color: #a1a1aa" → stilobjekt. Samma strängar som canvasens tavlor. */
function sx(css: string): CSSProperties {
  const hit = sxCache.get(css);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const key = part.slice(0, i).trim().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    if (key) out[key] = part.slice(i + 1).trim();
  }
  sxCache.set(css, out as CSSProperties);
  return out as CSSProperties;
}

const TQ = "#2dd4bf";
const LINE_OFF = "rgba(45,212,191,0)";
const PAGE_REST = "translate3d(0, 0, 0)";
const PAGE_OUT = "translate3d(100%, 0, 0)";
const PAGE_UNDER = "translate3d(-25%, 0, 0)";
const PAGE_CLASS = "transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform";

const PROVIDER_NAMES: Record<string, string> = {
  PostNordStamp: "PostNord Frimärke",
  PostNordParcel: "PostNord Paket",
  SchenkerPrivpak: "Schenker",
  DHLExpress: "DHL Express",
  DHL: "DHL",
  Instabox: "Instabox",
};
const providerName = (p: string) => PROVIDER_NAMES[p] ?? p;
const shortProvider = (p: string) => providerName(p).replace("PostNord ", "");
const weightLabel = (kg: number) => (kg < 1 ? `${Math.round(kg * 1000)} g` : `${kg} kg`);
const spaceNum = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const kr = (n: number) => `${spaceNum(n)} kr`;
const digits = (v: string, max: number) => v.replace(/[^0-9]/g, "").slice(0, max);
const shipKey = (o: { productId: number; providerId: number }) => `${o.providerId}:${o.productId}`;
/** Fraktarkets "gäller alla förseglade produkter" — ett eget val bredvid kortens gemensamma frakt. */
const SEALED_SCOPE = "@sealed";
/** En förseglad produkt (ask, box) väger aldrig som ett brev: förvald vikt i kg, som i gamla säljarket. */
const SEALED_DEFAULT_KG = 1;
const isSealedItem = (it: SellItem | undefined) => it?.isSingle === false;
/** Kort fyller sin ruta; en produktbild (ask, box) visas hel. */
const fitOf = (it: SellItem | undefined): "cover" | "contain" => (isSealedItem(it) ? "contain" : "cover");

interface ShippingSpan {
  weightKg: number;
  options: ShippingOption[];
}
/** Ett fraktval: gemensamt för alla annonser, eller en annons eget. */
interface ShipSel {
  picks: ShippingOption[];
  own: boolean;
  ownKr: string;
  weightKg: number | null;
  pkg: PackageSize;
}
/** Det som är ANNONSENS eget. Allt annat (frakt som standard, moms, community) delas. */
interface Draft {
  price: string;
  base: number | null;
  step: number | null;
  type: ListingType;
  days: number;
  cond: string;
  co: string;
  grade: string;
  images: string[];
  text: string | null;
  ship: ShipSel | null;
  aiNote: string | null;
  /** Vilka EXEMPLAR annonsen gäller (nycklar ur kortets `copies`); tom när kortet bara finns i ett. */
  copies: string[];
}
type Sub = { name: "pris" | "skick" | "bilder" | "frakt" | "text" | "mer" | "ex"; id: string | null };

const Chevron = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={sx("flex: none; fill: none; stroke: #a1a1aa; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round")}>
    <path d="m9 5 7 7-7 7" />
  </svg>
);
const Check = ({ size, color = "#0a0a0b", width = 3 }: { size: number; color?: string; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: color, strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round" }}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
const Plus = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={sx("fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round")}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
const Spinner = ({ size = 22 }: { size?: number }) => (
  <span aria-hidden="true" className="animate-spin" style={{ flex: "none", width: size, height: size, borderRadius: size / 2, border: "2px solid rgba(255,255,255,0.2)", borderTopColor: "#fafafa" }} />
);
/** Bocken i en ring: turkos = med, grå = inte. */
const Tick = ({ on, size = 24 }: { on: boolean; size?: number }) => (
  <span aria-hidden="true" style={{ flex: "none", width: size, height: size, borderRadius: size / 2, boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", border: `2px solid ${on ? TQ : "rgba(255,255,255,0.28)"}`, background: on ? TQ : "transparent" }}>
    <span style={{ opacity: on ? 1 : 0, display: "flex" }}>
      <Check size={Math.round(size * 0.58)} />
    </span>
  </span>
);
/** Ordflikar med tunn turkos linje under det valda — appens val-form. */
function Words(props: { items: { key: string; label: string }[]; active: string | null; onPick: (key: string) => void; size?: number; gap?: number; between?: boolean; scroll?: boolean; minWidth?: number }) {
  const size = props.size ?? 15;
  return (
    <div className={props.scroll ? "[scrollbar-width:none]" : undefined} style={{ display: "flex", gap: props.between ? undefined : (props.gap ?? 18), justifyContent: props.between ? "space-between" : undefined, overflowX: props.scroll ? "auto" : undefined }}>
      {props.items.map((it) => {
        const on = it.key === props.active;
        return (
          <button key={it.key} type="button" aria-pressed={on} onClick={() => props.onPick(it.key)} style={{ flex: "none", height: 44, minWidth: props.minWidth, fontSize: size, fontWeight: 600, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", color: on ? "#fafafa" : "#a1a1aa" }}>
            <span style={{ paddingBottom: 5, borderBottom: `2px solid ${on ? TQ : LINE_OFF}` }}>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}
function Switch(props: { label: string; sub?: string; on: boolean; onTap: () => void }) {
  return (
    <button type="button" aria-pressed={props.on} onClick={props.onTap} style={sx("width: 100%; min-height: 64px; display: flex; align-items: center; gap: 14px; border-bottom: 1px solid #232327; text-align: left")}>
      <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px")}>
        <span style={sx("font-size: 16px; font-weight: 600; line-height: 1.3")}>{props.label}</span>
        {props.sub && <span style={sx("font-size: 13px; color: #a1a1aa; font-variant-numeric: tabular-nums")}>{props.sub}</span>}
      </span>
      <span aria-hidden="true" style={{ flex: "none", position: "relative", width: 52, height: 32, borderRadius: 16, background: props.on ? TQ : "rgba(255,255,255,0.16)", transition: "background 0.2s" }}>
        <span style={{ position: "absolute", top: 3, left: 3, width: 26, height: 26, borderRadius: 13, background: "#fafafa", transform: props.on ? "translateX(20px)" : "translateX(0)", transition: "transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)" }} />
      </span>
    </button>
  );
}
const BackCircle = ({ label, onTap }: { label: string; onTap: () => void }) => (
  <button type="button" aria-label={label} onClick={onTap} style={sx("position: absolute; top: calc(env(safe-area-inset-top) + 8px); left: 16px; width: 44px; height: 44px; border-radius: 22px; display: flex; align-items: center; justify-content: center; background: rgba(30,30,34,0.72); border: 1px solid rgba(255,255,255,0.12)")}>
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={sx("fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round")}>
      <path d="m15 5-7 7 7 7" />
    </svg>
  </button>
);
const PageTitle = ({ children }: { children: ReactNode }) => (
  <div style={sx("position: absolute; top: calc(env(safe-area-inset-top) + 8px); left: 70px; right: 70px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 17px; font-weight: 600; white-space: nowrap")}>{children}</div>
);

/**
 * Kant-svep tillbaka för en sida i flödet: sidan följer fingret, sidan under (om någon)
 * följer med tillbaka och ljusnar — samma tal som resten av appen (lib/page-motion).
 * ⛔ Övergångarna bor i en KLASS, inte i React-stilen: en inline-övergång som stängts av
 * under draget hade annars aldrig kommit tillbaka (React skriver bara ändrade värden).
 */
function usePageSwipeBack(
  pageRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  refs: { under: React.RefObject<HTMLDivElement | null>; dim: React.RefObject<HTMLDivElement | null> },
  onBack: () => boolean
) {
  const backRef = useRef(onBack);
  backRef.current = onBack;
  useEffect(() => {
    const el = pageRef.current;
    if (!el || !enabled) return;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let dx = 0;
    let width = 1;
    let frame = 0;
    let dragging = false;
    let axis: "x" | null = null;
    const under = () => refs.under.current;
    const dim = () => refs.dim.current;
    const paint = () => {
      frame = 0;
      const p = dx / width;
      el.style.transform = `translate3d(${dx}px, 0, 0)`;
      const u = under();
      if (u) u.style.transform = `translate3d(${underlayShiftPercent(p)}%, 0, 0)`;
      const d = dim();
      if (d) d.style.opacity = String(underlayDimOpacity(p));
    };
    const setTransition = (value: string) => {
      el.style.transition = value;
      const u = under();
      if (u) u.style.transition = value;
      const d = dim();
      if (d) d.style.transition = value === "none" ? "none" : value.replace("transform", "opacity");
    };
    const clear = () => {
      for (const node of [el, under(), dim()]) if (node) node.style.transition = "";
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || e.touches[0].clientX > EDGE_ZONE_PX) return;
      dragging = true;
      axis = null;
      dx = 0;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startT = e.timeStamp;
      width = el.offsetWidth || 1;
    };
    const onMove = (e: TouchEvent) => {
      if (!dragging) return;
      const mx = e.touches[0].clientX - startX;
      const my = e.touches[0].clientY - startY;
      if (axis === null) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        if (mx <= 0 || Math.abs(mx) <= Math.abs(my) * 1.35) {
          dragging = false;
          return;
        }
        axis = "x";
        setTransition("none");
        // Svepet räknas härifrån, så sidan inte står still och hoppar ikapp fingret (ui-shell: SVEPETS FLYT).
        startX = e.touches[0].clientX;
        e.preventDefault();
        return;
      }
      e.preventDefault();
      dx = Math.max(0, mx);
      if (!frame) frame = window.requestAnimationFrame(paint);
    };
    const settle = (complete: boolean) => {
      if (frame) {
        window.cancelAnimationFrame(frame);
        paint();
      }
      const duration = swipeSettleDuration(dx / width, complete);
      setTransition(pageMotionTransition("transform", duration));
      el.style.transform = complete ? PAGE_OUT : PAGE_REST;
      const u = under();
      if (u) u.style.transform = complete ? PAGE_REST : PAGE_UNDER;
      const d = dim();
      if (d) d.style.opacity = String(underlayDimOpacity(complete ? 1 : 0));
      window.setTimeout(() => {
        clear();
        // Fullföljt: React tar över med samma lägen som sidorna redan står i.
        if (complete && !backRef.current()) {
          el.style.transform = PAGE_REST;
          if (u) u.style.transform = PAGE_UNDER;
          if (d) d.style.opacity = String(underlayDimOpacity(0));
        }
      }, duration);
    };
    const onEnd = (e: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      if (axis !== "x") return;
      settle(resolveBackSwipe({ dx, width, velocityPxPerMs: dx / Math.max(1, e.timeStamp - startT) }));
    };
    const onCancel = () => {
      if (!dragging) return;
      dragging = false;
      if (axis === "x") settle(false);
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
    // refs är stabila objekt; lyssnarna ska bara bytas när sidan slås av/på.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}

export function ScanSellFlow(props: {
  items: SellItem[];
  open: boolean;
  onClose: () => void;
  /** Annonserna är uppe: nycklarna (skanningarna) som nu ligger i samlingen, till salu. */
  onListed: (keys: string[]) => void;
  /** Communityn syns för användaren ⇒ "Lägg också upp i Köp, sälj & byt" går att slå på. */
  communityV2: boolean;
  /** Varifrån korten kommer: skannerns bricka (standard) eller poster som redan ligger i samlingen. */
  source?: "scanner" | "collection";
}) {
  const t = useTranslations("Scanner");
  const tc = useTranslations("Collection");
  const tCond = useTranslations("Condition");
  const tLang = useTranslations("Language");
  const locale = useLocale();
  const { items } = props;
  // Monteras flödet redan öppet (Samlingen laddar det först vid tryck) hade sidorna stått på plats
  // direkt, utan att glida in. Det öppnas därför en bildruta EFTER att det ritats stängt.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setArmed(true));
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, []);
  const open = props.open && armed;
  const itemOf = useMemo(() => new Map(items.map((it) => [it.key, it])), [items]);
  const valueOf = useCallback((key: string) => itemOf.get(key)?.estimatedValue ?? null, [itemOf]);

  // ---- var i flödet ----
  const [how, setHow] = useState(false);
  const [groupsOn, setGroupsOn] = useState(false);
  const [listOn, setListOn] = useState(false);
  const [done, setDone] = useState(false);
  const [connect, setConnect] = useState(false);
  const [groups, setGroups] = useState<string[][]>([]);
  const [queue, setQueue] = useState<SellListing[]>([]);
  // ---- gemensamt för alla annonser ----
  const [spans, setSpans] = useState<ShippingSpan[]>([]);
  const [shared, setShared] = useState<ShipSel>({ picks: [], own: false, ownKr: "20", weightKg: null, pkg: DEFAULT_PACKAGE_SIZE });
  // Förseglade produkter delar en EGEN frakt (tyngre) — kortens brevfrakt gäller aldrig en ask.
  const [sealedSpans, setSealedSpans] = useState<ShippingSpan[]>([]);
  const [sharedSealed, setSharedSealed] = useState<ShipSel>({ picks: [], own: false, ownKr: "79", weightKg: null, pkg: DEFAULT_PACKAGE_SIZE });
  const anySealed = items.some(isSealedItem);
  const [showWeights, setShowWeights] = useState(false);
  const [vatOn, setVatOn] = useState(false);
  const [vatRate, setVatRate] = useState<number>(DEFAULT_VAT_RATE);
  const [forum, setForum] = useState(false);
  // Scoutr-ramen på annonsens första bild (förhandsvisning TRADERA_FRAME, lib/listing-frame.ts).
  // Grinden frågas en gång; säljaren kan alltid slå av ramen.
  const [frameAllowed, setFrameAllowed] = useState(false);
  const [frameOn, setFrameOn] = useState(true);
  const [framePreview, setFramePreview] = useState<{ src: string; url: string } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/feature-preview?feature=TRADERA_FRAME", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { allowed?: boolean } | null) => alive && setFrameAllowed(j?.allowed === true))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  // ---- annonsernas egna ----
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [off, setOff] = useState<Record<string, true>>({});
  const [listed, setListed] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [batch, setBatch] = useState<{ ids: string[]; at: number } | null>(null);
  const [sub, setSub] = useState<Sub | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const groupsRef = useRef<HTMLDivElement>(null);
  const groupsDimRef = useRef<HTMLDivElement>(null);
  const groupsScrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const baseDimRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLImageElement>(null);
  /**
   * SIDAN UNDER (Samlingen): en kopia av sidan man stod på, som i resten av appen — den ligger en
   * fjärdedel åt vänster medan en sida ligger över den och följer med tillbaka i svepet. Kopian
   * ligger UNDER flikraden (z-39), så flikarna står still precis som under produktvyn. I skannern
   * finns ingen kopia (elementet är dolt) och sidan under tonas bara.
   */
  const underRef = useRef<HTMLDivElement>(null);
  const underTimer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const say = useCallback((msg: string) => {
    window.clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  useEffect(() => {
    const under = underRef.current;
    if (!under) return;
    window.clearTimeout(underTimer.current);
    if (!open) {
      // Kvar tills sidan ovanpå glidit ut; sedan bort (den riktiga sidan står redan exakt där).
      underTimer.current = window.setTimeout(() => {
        under.style.display = "none";
        under.replaceChildren();
      }, 440);
      return;
    }
    if (props.source !== "collection") return;
    const copy = cloneSwipeShell();
    if (!copy) return;
    under.replaceChildren();
    mountShellCopy(under, copy.shell, copy.top);
    under.style.display = "block";
    restoreUnderlayScroll(under);
    // Utlagd FÖRE Reacts nästa rendering: glidningen åt vänster måste ha ett läge att börja från.
    void under.offsetWidth;
    // ⛔ Bara `open`: kopian tas en gång, när flödet öppnas över sidan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Flödet öppnas: börja om från frågan (eller direkt i listan när det bara är ett kort).
  useEffect(() => {
    if (!open) return;
    const keys = items.map((it) => it.key);
    setGroupsOn(false);
    setDone(false);
    setConnect(false);
    setDrafts({});
    setOff({});
    setListed({});
    setErrors({});
    setBatch(null);
    setSub(null);
    setSubOpen(false);
    setPick(null);
    setGroups(separateGroups(keys));
    if (keys.length === 1) {
      setQueue(listingsFromGroups(separateGroups(keys)));
      setHow(false);
      setListOn(true);
    } else {
      setQueue([]);
      setListOn(false);
      setHow(true);
    }
    // ⛔ Bara `open`: `items` är en ny lista vid varje rendering hos anroparen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Traderas fraktsätt hämtas en gång när flödet öppnas (rutten rör ingen databas).
  useEffect(() => {
    if (!open || spans.length > 0) return;
    let alive = true;
    void apiFetch<{ spans: ShippingSpan[] }>("/api/tradera/shipping-options?single=1")
      .then((data) => {
        if (!alive || data.spans.length === 0) return;
        setSpans(data.spans);
        const span = data.spans[0];
        const fitting = optionsForPackage(span.options, DEFAULT_PACKAGE_SIZE);
        setShared((s) => ({ ...s, weightKg: span.weightKg, picks: fitting[0] ? [fitting[0]] : [] }));
      })
      .catch(() => {
        // Utan lista finns bara "Egen frakt" — som i gamla arket.
        setShared((s) => ({ ...s, own: true }));
      });
    return () => {
      alive = false;
    };
  }, [open, spans.length]);
  useEffect(() => {
    if (!open || !anySealed || sealedSpans.length > 0) return;
    let alive = true;
    void apiFetch<{ spans: ShippingSpan[] }>("/api/tradera/shipping-options?single=0")
      .then((data) => {
        if (!alive || data.spans.length === 0) return;
        setSealedSpans(data.spans);
        const span = data.spans.find((sp) => sp.weightKg === SEALED_DEFAULT_KG) ?? data.spans[0];
        const fitting = optionsForPackage(span.options, DEFAULT_PACKAGE_SIZE);
        setSharedSealed((prev) => ({ ...prev, weightKg: span.weightKg, picks: fitting[0] ? [fitting[0]] : [] }));
      })
      .catch(() => {
        setSharedSealed((prev) => ({ ...prev, own: true }));
      });
    return () => {
      alive = false;
    };
  }, [open, anySealed, sealedSpans.length]);

  // ---- en annons ----
  const cardsOf = useCallback((l: SellListing) => l.keys.map((k) => itemOf.get(k)).filter((c): c is SellItem => !!c), [itemOf]);
  /** Exemplaren att välja bland: bara en annons med ETT kort som användaren äger flera av. */
  const copiesOf = useCallback(
    (l: SellListing): SellCopy[] | null => {
      const cards = cardsOf(l);
      return cards.length === 1 && (cards[0].copies?.length ?? 0) > 1 ? cards[0].copies! : null;
    },
    [cardsOf]
  );
  const defaultDraft = useCallback(
    (l: SellListing): Draft => {
      const cards = cardsOf(l);
      const value = listingValueKr(cards.map((c) => c.estimatedValue));
      const own = copiesOf(l);
      return {
        price: value != null ? String(value) : "",
        base: value,
        step: value != null ? 0 : null,
        type: "BUY_NOW",
        days: DEFAULT_AUCTION_DURATION,
        // Förseglat: postens eget skick när det är ett av de tre lägena (Förseglad / Öppnad …), annars Förseglad.
        cond: cards.some(isSealedItem) ? (cards.length === 1 && ["SEALED", "NEAR_MINT", "GOOD"].includes(cards[0].condition) ? cards[0].condition : "SEALED") : (cards[0]?.condition ?? "NEAR_MINT"),
        co: cards.length === 1 ? (cards[0].gradingCompany ?? "") : "",
        grade: cards.length === 1 ? (cards[0].grade ?? "") : "",
        images: cards.map((c) => c.photo).filter((p): p is string => !!p),
        text: null,
        ship: null,
        aiNote: null,
        // Förvalt: det första exemplaret som inte redan ligger ute (äldsta köpet först).
        copies: own ? [(own.find((c) => !c.listed) ?? own[0]).key] : [],
      };
    },
    [cardsOf, copiesOf]
  );
  const listingById = useMemo(() => new Map(queue.map((l) => [l.id, l])), [queue]);
  const draftOf = (id: string): Draft => {
    const l = listingById.get(id);
    return drafts[id] ?? (l ? defaultDraft(l) : { price: "", base: null, step: null, type: "BUY_NOW", days: DEFAULT_AUCTION_DURATION, cond: "NEAR_MINT", co: "", grade: "", images: [], text: null, ship: null, aiNote: null, copies: [] });
  };
  const patchDraft = (id: string, patch: Partial<Draft>) => setDrafts((prev) => ({ ...prev, [id]: { ...draftOfRef.current(id), ...prev[id], ...patch } }));
  const draftOfRef = useRef(draftOf);
  draftOfRef.current = draftOf;

  const condLabel = (c: string) => (c in CONDITION_LABELS ? tCond(c) : c);
  /** En annons med en förseglad produkt i: egna skickord, egen (tyngre) frakt, "objekt" i stället för "kort". */
  const isSealed = (l: SellListing | undefined) => !!l && cardsOf(l).some(isSealedItem);
  /** Skicket som det ska läsas för annonsen: förseglat har tre egna lägen under samma nycklar. */
  const condText = (l: SellListing | undefined, c: string) => (isSealed(l) && ["SEALED", "NEAR_MINT", "GOOD"].includes(c) ? t(`sfCondSealed_${c}` as "sfCondSealed_SEALED") : condLabel(c));
  const baseShipOf = (l: SellListing | undefined) => (isSealed(l) ? sharedSealed : shared);
  const langLabel = (l: string) => (l in LANGUAGE_LABELS ? tLang(l) : l);
  /** Hur många exemplar annonsen säljer (1 utom när flera är bockade i "Vilka exemplar?"). */
  const countOf = (l: SellListing) => (copiesOf(l) ? Math.max(1, draftOf(l.id).copies.length) : 1);
  /** Marknadsvärdet för det annonsen säljer, i kronor. */
  const marketKr = (l: SellListing) => {
    const value = listingValueKr(cardsOf(l).map((c) => c.estimatedValue));
    return value != null ? value * countOf(l) : null;
  };
  const nameOf = (l: SellListing) => {
    const cards = cardsOf(l);
    if (cards.length > 1) return t(isSealed(l) ? "sfGroupNameMixed" : "sfGroupName", { count: cards.length });
    const count = countOf(l);
    return `${count > 1 ? `${count} × ` : ""}${cards[0]?.name ?? ""}`;
  };
  /** Bocka i/ur ett exemplar: priset följer antalet (två exemplar = dubbla priset), minst ett är kvar. */
  const toggleCopy = (id: string, key: string) => {
    const d = draftOf(id);
    const sel = d.copies.includes(key) ? d.copies.filter((k) => k !== key) : [...d.copies, key];
    if (sel.length === 0) return;
    const was = Math.max(1, d.copies.length);
    const price = Math.round(Number(d.price)) || 0;
    patchDraft(id, {
      copies: sel,
      ...(price > 0 ? { price: String(Math.max(1, Math.round((price / was) * sel.length))) } : {}),
      base: d.base != null ? Math.round((d.base / was) * sel.length) : null,
    });
  };
  const subLineOf = (l: SellListing) => {
    const cards = cardsOf(l);
    if (cards.length === 1) return cards[0].setName ?? "";
    const names = cards.map((c) => c.name);
    return names.length > 3 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  };
  const textOf = (l: SellListing): string => {
    const d = draftOf(l.id);
    if (d.text != null) return d.text;
    const cards = cardsOf(l);
    const grading = gradingLabel(d.co, d.grade);
    if (cards.length > 1) {
      return [
        t(isSealed(l) ? "sfDescGroupHeadMixed" : "sfDescGroupHead", { count: cards.length }),
        ...cards.map((c) => `· ${c.name}${c.setName ? `, ${c.setName}` : ""}`),
        t("sfDescCond", { condition: condText(l, d.cond) }),
        "",
        t("sfDescMany"),
      ].join("\n");
    }
    const c = cards[0];
    if (!c) return "";
    const count = countOf(l);
    return [
      `${count > 1 ? `${count} × ` : ""}${c.name}${c.setName ? `, ${c.setName}` : ""}`,
      grading ? t("sfDescGrading", { grading }) : null,
      t("sfDescCond", { condition: condText(l, d.cond) }),
      // Språket är ett KORTS egenskap; en ask har inget att uppge.
      isSealedItem(c) ? null : t("sfDescLang", { language: langLabel(c.language) }),
      "",
      t("sfDescOne"),
    ]
      .filter((line) => line !== null)
      .join("\n");
  };

  // ---- frakt ----
  const shipSelOf = (id: string | null): ShipSel => (id === SEALED_SCOPE ? sharedSealed : id ? (draftOf(id).ship ?? baseShipOf(listingById.get(id))) : shared);
  const shipCosts = (sel: ShipSel) => [...sel.picks.map((o) => o.priceKr), ...(sel.own ? [Math.round(Number(sel.ownKr) || 0)] : [])];
  const shipText = (sel: ShipSel, short = true): string => {
    const costs = shipCosts(sel);
    if (costs.length === 0) return t("sfPickShipping");
    if (costs.length === 1) {
      const name = sel.own && sel.picks.length === 0 ? t("sfOwnShipping") : short ? shortProvider(sel.picks[0].provider) : providerName(sel.picks[0].provider);
      return `${name} ${kr(costs[0])}`;
    }
    return t("sfShipFrom", { price: kr(cheapestShippingKr(costs)) });
  };
  const shipPayload = (sel: ShipSel) => [
    ...sel.picks.map((o) => ({ costKr: o.priceKr, productId: o.productId, providerId: o.providerId, ...(sel.weightKg != null ? { weightKg: sel.weightKg } : {}) })),
    ...(sel.own ? [{ costKr: Math.round(Number(sel.ownKr) || 0) }] : []),
  ];
  const shipMeta = (o: ShippingOption): string => {
    const parts = [o.tracked ? tc("sellShipTracked") : tc("sellShipUntracked"), o.servicePoint ? tc("sellShipServicePoint") : tc("sellShipMailbox")];
    if (!o.insured) parts.push(tc("sellShipNotInsured"));
    if (o.minDays != null) parts.push(o.maxDays != null && o.maxDays !== o.minDays ? tc("sellShipDaysRange", { min: o.minDays, max: o.maxDays }) : tc("sellShipDays", { days: o.minDays }));
    return parts.join(" · ");
  };

  // ---- stegen ----
  const allKeys = items.map((it) => it.key);
  const toList = (gs: string[][]) => {
    const sorted = sortGroupsByValue(gs, valueOf);
    setQueue(listingsFromGroups(sorted));
    setErrors({});
    setHow(false);
    setListOn(true);
  };
  const closeAll = () => {
    setHow(false);
    setGroupsOn(false);
    setListOn(false);
    setSubOpen(false);
    props.onClose();
  };
  /** Ett steg bakåt från listan: till "Vilka säljs ihop?" om man kom därifrån, annars ut. */
  const listBack = (): boolean => {
    if (batch) return false;
    setSubOpen(false);
    if (groupsOn) {
      setGroups(queue.filter((l) => !listed[l.id]).map((l) => [...l.keys]));
      setListOn(false);
      return true;
    }
    closeAll();
    return true;
  };
  const groupsBack = (): boolean => {
    setPick(null);
    setGroupsOn(false);
    props.onClose();
    return true;
  };
  usePageSwipeBack(listRef, open && listOn && !done, { under: groupsOn ? groupsRef : underRef, dim: groupsOn ? groupsDimRef : baseDimRef }, listBack);
  usePageSwipeBack(groupsRef, open && groupsOn && !listOn, { under: underRef, dim: baseDimRef }, groupsBack);

  // ---- dra korten mellan annonserna ----
  const drag = useRef<{ key: string; x0: number; y0: number; on: boolean } | null>(null);
  const dragged = useRef(0);
  const auto = useRef<{ dir: number; timer: number | undefined; x: number; y: number }>({ dir: 0, timer: undefined, x: 0, y: 0 });
  const zoneAt = (x: number, y: number): string | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const zone = (el as HTMLElement).closest?.("[data-sell-zone]");
      if (zone) return zone.getAttribute("data-sell-zone");
    }
    return null;
  };
  const moveGhost = (x: number, y: number) => {
    const box = groupsRef.current?.getBoundingClientRect();
    const ghost = ghostRef.current;
    if (!box || !ghost) return;
    ghost.style.transform = `translate3d(${x - box.left - 30}px, ${y - box.top - 52}px, 0) rotate(-4deg) scale(1.12)`;
  };
  const dropCard = (key: string, zone: string | null) => {
    setGroups((gs) => (zone && zone.startsWith("T") ? moveCard(gs, key, Number(zone.slice(1))) : moveCard(gs, key, "own")));
    setPick(null);
  };
  const onCardDown = (key: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    drag.current = { key, x0: e.clientX, y0: e.clientY, on: false };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Äldre WebView utan pekarfångst: draget fungerar ändå så länge fingret är kvar på sidan.
    }
  };
  const stopAuto = () => {
    window.clearInterval(auto.current.timer);
    auto.current.timer = undefined;
    auto.current.dir = 0;
  };
  const onDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.on && dx * dx + dy * dy < 64) return;
    if (!d.on) {
      d.on = true;
      hapticTick();
      setDragKey(d.key);
      setPick(null);
    }
    moveGhost(e.clientX, e.clientY);
    auto.current.x = e.clientX;
    auto.current.y = e.clientY;
    // Nära kanten rullar listan, så ett kort når en annons längre ned.
    const box = groupsRef.current?.getBoundingClientRect();
    const rel = box ? (e.clientY - box.top) / (box.height || 1) : 0.5;
    auto.current.dir = rel < 0.24 ? -1 : rel > 0.8 ? 1 : 0;
    if (auto.current.dir && auto.current.timer === undefined) {
      auto.current.timer = window.setInterval(() => {
        const scroller = groupsScrollRef.current;
        if (!scroller || !drag.current || !auto.current.dir) return stopAuto();
        scroller.scrollTop += auto.current.dir * 9;
        setDragOver(zoneAt(auto.current.x, auto.current.y));
      }, 16);
    }
    const over = zoneAt(e.clientX, e.clientY);
    setDragOver((prev) => (prev === over ? prev : over));
  };
  const onDragEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    stopAuto();
    if (!d || !d.on) return;
    dragged.current = Date.now();
    dropCard(d.key, zoneAt(e.clientX, e.clientY));
    setDragKey(null);
    setDragOver(null);
  };
  // Spökkortet får sitt läge direkt i DOM; när det dyker upp måste det stå rätt från första rutan.
  useEffect(() => {
    if (dragKey) moveGhost(auto.current.x, auto.current.y);
  }, [dragKey]);

  // ---- lägg upp ----
  const included = queue.filter((l) => !off[l.id] && !listed[l.id]);
  const missingPhoto = included.filter((l) => draftOf(l.id).images.length === 0);
  const sumKr = included.reduce((s, l) => s + (Math.round(Number(draftOf(l.id).price)) || 0), 0);
  const pending = queue.filter((l) => !listed[l.id]);
  const cardListings = pending.filter((l) => !isSealed(l));
  const sealedListings = pending.filter((l) => isSealed(l));
  const ownCount = (ls: SellListing[]) => ls.filter((l) => draftOf(l.id).ship).length;

  const crossPost = async (l: SellListing, d: Draft, url: string) => {
    const keys: { key: string; thumbKey: string | null }[] = [];
    for (const src of d.images.slice(0, 6)) {
      const form = new FormData();
      form.append("file", dataUrlToBlob(src), "bild.jpg");
      const res = await fetch("/api/community/upload", { method: "POST", credentials: "include", body: form });
      if (!res.ok) break;
      const data = (await res.json()) as { key: string; thumbKey: string | null };
      keys.push({ key: data.key, thumbKey: data.thumbKey });
    }
    const cards = cardsOf(l);
    await apiFetch("/api/community/posts", {
      method: "POST",
      body: {
        groupSlug: "kop-salj-byt",
        title: (cards.length > 1 ? cards.map((c) => c.name).join(", ") : [cards[0]?.name, cards[0]?.setName].filter(Boolean).join(" · ")).slice(0, 120),
        content: textOf(l).trim() || nameOf(l),
        images: keys,
        listingKind: "SELL",
        priceKr: Math.round(Number(d.price)),
        ...(["MINT", "NEAR_MINT", "EXCELLENT", "GOOD", "LIGHT_PLAYED", "PLAYED", "SEALED"].includes(d.cond) ? { condition: d.cond } : {}),
        ...(cards.length === 1 && cards[0].slug ? { productSlug: cards[0].slug } : {}),
        traderaUrl: url,
      },
    });
  };
  const createOne = async (l: SellListing): Promise<string> => {
    const d = draftOf(l.id);
    const cards = cardsOf(l);
    const ids: string[] = [];
    // Flera exemplar av SAMMA kort i en annons: posterna + antal ur var och en (servern delar ut dem).
    let sameCard: { collectionItemId: string; quantity: number }[] | null = null;
    const own = copiesOf(l);
    if (own) {
      const chosen = own.filter((c) => d.copies.includes(c.key) && !c.listed);
      if (chosen.length === 0) throw new Error(t("sfErrFailed"));
      ids.push(chosen[0].collectionItemId);
      if (chosen.length > 1) {
        const per = new Map<string, number>();
        for (const c of chosen) per.set(c.collectionItemId, (per.get(c.collectionItemId) ?? 0) + 1);
        sameCard = [...per].map(([collectionItemId, quantity]) => ({ collectionItemId, quantity }));
      }
    } else {
      for (const c of cards) {
        // Samlingen: exemplaret som inte redan ligger ute. Skannern: posten skapas först nu.
        const id = c.copies?.find((x) => !x.listed)?.collectionItemId ?? c.collectionItemId ?? (c.ensureCollectionItemId ? await c.ensureCollectionItemId() : null);
        if (!id) throw new Error(t("sfErrFailed"));
        ids.push(id);
      }
    }
    const priceKr = Math.round(Number(d.price));
    const { url } = await apiFetch<{ url: string }>("/api/tradera/sell", {
      method: "POST",
      body: {
        collectionItemId: ids[0],
        ...(sameCard ? { copies: sameCard } : ids.length > 1 ? { copies: ids.map((id) => ({ collectionItemId: id, quantity: 1 })), group: true } : {}),
        listingType: d.type,
        ...(d.type === "AUCTION" ? { startPriceKr: priceKr, durationDays: d.days } : { priceKr }),
        shippingOptions: shipPayload(d.ship ?? baseShipOf(l)),
        ...(vatOn ? { vatPercent: vatRate } : {}),
        condition: d.cond,
        ...(d.co && d.grade ? { gradingCompany: d.co, grade: d.grade } : {}),
        description: textOf(l).trim() || undefined,
        imagesBase64: frameAllowed && frameOn && d.images.length > 0 ? [await frameListingImage(d.images[0]), ...d.images.slice(1)] : d.images,
      },
    });
    return url;
  };
  const putUp = async () => {
    if (batch) return;
    if (included.length === 0) return say(t("sfPickOne"));
    for (const l of included) {
      const d = draftOf(l.id);
      if (!(Math.round(Number(d.price)) > 0)) return say(t("sfErrPrice"));
      if (d.images.length === 0) return say(t("sfErrPhoto", { name: nameOf(l) }));
      if (shipCosts(d.ship ?? baseShipOf(l)).length === 0) return say(t("sfErrShipping", { name: nameOf(l) }));
    }
    const ids = included.map((l) => l.id);
    setErrors({});
    let ok = 0;
    const up: Record<string, string> = {};
    for (let i = 0; i < included.length; i++) {
      const l = included[i];
      setBatch({ ids, at: i });
      try {
        const url = await createOne(l);
        up[l.id] = url;
        ok++;
        setListed((prev) => ({ ...prev, [l.id]: url }));
        hapticTick();
        if (forum && props.communityV2) await crossPost(l, draftOf(l.id), url).catch(() => undefined);
      } catch (e) {
        const msg = e instanceof Error ? e.message : t("sfErrFailed");
        // Inget Tradera-konto kopplat: stanna direkt och visa vägen dit i stället för N likadana fel.
        if (/Tradera-konto|Tradera account|Tradera-kopplingen|Tradera connection/i.test(msg)) {
          setBatch(null);
          setConnect(true);
          return;
        }
        setErrors((prev) => ({ ...prev, [l.id]: msg }));
      }
    }
    setBatch(null);
    if (ok > 0) props.onListed(included.filter((l) => up[l.id]).flatMap((l) => l.keys));
    if (ok === included.length) {
      hapticImpact();
      setDone(true);
    }
  };

  // ---- bilder och AI-skick ----
  const addFiles = async (id: string, files: File[]) => {
    if (files.length === 0) return;
    try {
      const urls = await Promise.all(files.map(readAsDataUrl));
      patchDraft(id, { images: [...draftOf(id).images, ...urls].slice(0, 12) });
    } catch {
      say(tc("sellImageReadFailed"));
    }
    if (fileRef.current) fileRef.current.value = "";
  };
  const gradeWithAi = async (id: string) => {
    const d = draftOf(id);
    if (aiBusy) return;
    if (d.images.length < 2) {
      fileRef.current?.click();
      return;
    }
    setAiBusy(id);
    patchDraft(id, { aiNote: null });
    try {
      const l = listingById.get(id);
      const data = await apiFetch<{ overallGrade: number | null }>("/api/grading/grade", {
        method: "POST",
        body: { front: d.images[0], back: d.images[1], cardName: l ? cardsOf(l)[0]?.name : undefined, locale },
      });
      if (data.overallGrade == null) throw new Error("grade");
      const next = gradeToCondition(data.overallGrade);
      patchDraft(id, { cond: next, aiNote: t("sfUnsureResult", { grade: data.overallGrade.toFixed(1).replace(".", ","), condition: condLabel(next) }) });
    } catch {
      say(t("sfUnsureFail"));
    } finally {
      setAiBusy(null);
    }
  };

  const openSub = (name: Sub["name"], id: string | null) => {
    setSub({ name, id });
    setSubOpen(true);
  };
  const subId = sub?.id ?? null;
  const subListing = subId ? listingById.get(subId) : undefined;
  const subDraft = subId ? draftOf(subId) : null;
  // Förhandsvisningen av ramen: räknas om bara när första bilden byts.
  const firstPhoto = sub?.name === "bilder" && frameAllowed && frameOn ? (subDraft?.images[0] ?? null) : null;
  useEffect(() => {
    if (!firstPhoto || framePreview?.src === firstPhoto) return;
    let alive = true;
    frameListingImage(firstPhoto)
      .then((url) => alive && setFramePreview({ src: firstPhoto, url }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [firstPhoto, framePreview?.src]);
  const subTitle = sub ? { pris: t("sfPriceTitle"), skick: isSealed(subListing) ? t("sfCond") : t("sfCondTitle"), bilder: t("sfPhotosTitle"), frakt: t("sfShipTitle"), text: t("sfTextTitle"), mer: t("sfMoreTitle"), ex: t("sfCopiesTitle") }[sub.name] : "";

  // Fraktarket: den gemensamma frakten, eller EN annons egen.
  // Fraktarkets tre lägen: kortens gemensamma (null), de förseglades gemensamma, eller EN annons egen.
  const shipScope = sub?.name === "frakt" ? subId : null;
  const shipId = shipScope && shipScope !== SEALED_SCOPE ? shipScope : null;
  const shipListing = shipId ? listingById.get(shipId) : undefined;
  const shipOwn = shipId ? draftOf(shipId).ship : null;
  const shipSel = shipSelOf(shipScope);
  const setShip = (patch: Partial<ShipSel>) => {
    if (shipId) patchDraft(shipId, { ship: { ...shipSelOf(shipId), ...patch } });
    else if (shipScope === SEALED_SCOPE) setSharedSealed((prev) => ({ ...prev, ...patch }));
    else setShared((prev) => ({ ...prev, ...patch }));
  };
  const shipSpans = shipScope === SEALED_SCOPE || isSealed(shipListing) ? sealedSpans : spans;
  const span = shipSpans.find((sp) => sp.weightKg === shipSel.weightKg) ?? null;
  const spanOptions = span ? optionsForPackage(span.options, shipSel.pkg) : [];

  const moreValue = [forum ? t("sfForumOn") : null, vatOn ? t("sfVatOn", { rate: vatRate }) : null].filter(Boolean).join(" · ") || t("sfMoreValueOff");
  const moving = dragKey ?? pick;
  const fromIndex = moving ? groups.findIndex((g) => g.includes(moving)) : -1;
  const pageOn = groupsOn || listOn;
  const doneKeys = queue.filter((l) => listed[l.id]);
  const doneAuctions = doneKeys.filter((l) => draftOf(l.id).type === "AUCTION").length;
  const active = open && (how || pageOn || done || connect);

  return (
    // ⛔ `data-no-swipe`: flödet ligger INUTI skannern i DOM, så en beröring här bubblar till skannerns eget
    // kant-svep. Utan märket svarade BÅDA på samma svep — listan gled tillbaka OCH skannern stängdes
    // ("it swipes more than one page at a time", ägaren 2026-11-30). Bakåt är alltid ETT steg.
    <div data-no-swipe className={cn("fixed inset-0 z-[62] overflow-hidden text-[#fafafa]", !active && "pointer-events-none")} style={{ WebkitFontSmoothing: "antialiased" }}>
      {/* Skannern bakom tonas ned medan en sida ligger över den. */}
      <div ref={baseDimRef} aria-hidden="true" className="pointer-events-none transition-opacity duration-[400ms]" style={{ position: "absolute", inset: 0, background: "#000000", opacity: open && pageOn ? 0.4 : 0 }} />
      {armed &&
        createPortal(
          <div ref={underRef} data-swipe-back-underlay aria-hidden="true" className={cn("pointer-events-none fixed inset-0 z-[39] hidden overflow-hidden bg-surface [contain:strict]", PAGE_CLASS)} style={{ transform: open && pageOn ? PAGE_UNDER : PAGE_REST }} />,
          document.body
        )}

      {/* ===== HUR VILL DU SÄLJA DEM? ===== */}
      <V2Sheet open={open && how} title={t("sfHowTitle")} closeLabel={t("sfNotNow")} onClose={closeAll} kicker={t(anySealed ? "sfHowKickerMixed" : "sfHowKicker", { count: items.length, sum: kr(Math.round(items.reduce((s, it) => s + (it.estimatedValue ?? 0), 0) / 100)) })}>
        <div style={sx("border-top: 1px solid #232327")}>
          {(
            [
              { key: "sep", title: t("sfHowSeparate"), sub: t("sfHowSeparateSub", { count: items.length }), lefts: [0, 33, 66], rots: [0, 0, 0], go: () => toList(separateGroups(allKeys)) },
              { key: "tog", title: t("sfHowTogether"), sub: t(anySealed ? "sfHowTogetherSubMixed" : "sfHowTogetherSub", { count: items.length }), lefts: [20, 33, 46], rots: [-10, 0, 10], go: () => toList([allKeys]) },
              {
                key: "mix",
                title: t("sfHowMix"),
                sub: t("sfHowMixSub"),
                lefts: [4, 17, 62],
                rots: [-8, 6, 0],
                go: () => {
                  setGroups(sortGroupsByValue(separateGroups(allKeys), valueOf));
                  setHow(false);
                  setGroupsOn(true);
                },
              },
            ] as const
          ).map((row) => (
            <button key={row.key} type="button" onClick={row.go} style={sx("width: 100%; height: 86px; display: flex; align-items: center; gap: 14px; border-bottom: 1px solid #232327; text-align: left")}>
              <span aria-hidden="true" style={sx("position: relative; flex: none; width: 96px; height: 50px")}>
                {items.slice(0, 3).map((it, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={it.key} src={it.imageUrl ?? it.photo ?? ""} alt="" style={{ ...sx("position: absolute; top: 4px; width: 30px; height: 42px; object-fit: cover; border-radius: 3px; box-shadow: 0 3px 8px rgba(0,0,0,0.5)"), objectFit: fitOf(it), left: row.lefts[i], transform: `rotate(${row.rots[i]}deg)` }} />
                ))}
              </span>
              <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px")}>
                <span style={sx("font-size: 18px; font-weight: 600")}>{row.title}</span>
                <span style={sx("font-size: 14px; color: #a1a1aa")}>{row.sub}</span>
              </span>
              <Chevron />
            </button>
          ))}
        </div>
      </V2Sheet>

      {/* ===== VILKA SÄLJS IHOP? ===== */}
      <div
        ref={groupsRef}
        aria-hidden={!(open && groupsOn && !listOn)}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        className={PAGE_CLASS}
        style={{ position: "absolute", inset: 0, zIndex: 10, background: "#000000", touchAction: "pan-y", userSelect: "none", WebkitUserSelect: "none", transform: !(open && groupsOn) ? PAGE_OUT : listOn ? PAGE_UNDER : PAGE_REST, boxShadow: open && groupsOn ? "-18px 0 40px rgba(0,0,0,0.6)" : "none", pointerEvents: open && groupsOn && !listOn ? "auto" : "none" }}
      >
        <BackCircle label={t("sfBack")} onTap={groupsBack} />
        <PageTitle>{t("sfGroupsTitle")}</PageTitle>
        <div style={sx("position: absolute; top: calc(env(safe-area-inset-top) + 60px); left: 20px; right: 20px; font-size: 14px; line-height: 1.4; color: #a1a1aa")}>{t(anySealed ? "sfGroupsHintMixed" : "sfGroupsHint")}</div>
        <div ref={groupsScrollRef} className="[scrollbar-width:none]" style={sx("position: absolute; left: 0; right: 0; top: calc(env(safe-area-inset-top) + 92px); bottom: calc(env(safe-area-inset-bottom) + 100px); overflow-y: auto; touch-action: pan-y; box-sizing: border-box; padding: 8px 20px 20px")}>
          {groups.map((g, gi) => {
            const id = `T${gi}`;
            const target = !!moving && fromIndex !== gi;
            const over = dragOver === id && target;
            const lit = over || (target && !!pick);
            const worth = listingValueKr(g.map(valueOf));
            return (
              <div
                key={g.join("+")}
                data-sell-zone={id}
                onClick={() => {
                  if (pick) dropCard(pick, id);
                }}
                style={{ marginBottom: 10, padding: "12px 14px 14px", borderRadius: 18, background: over ? "rgba(45,212,191,0.14)" : "rgba(255,255,255,0.04)", border: `1px ${lit ? "dashed" : "solid"} ${lit ? TQ : "rgba(255,255,255,0.1)"}`, transition: "border-color .15s, background .15s" }}
              >
                <div style={sx("display: flex; align-items: baseline; justify-content: space-between; gap: 10px")}>
                  <span style={sx("font-size: 13px; color: #a1a1aa")}>{g.length > 1 ? t(g.some((k) => isSealedItem(itemOf.get(k))) ? "sfListingGroupMixed" : "sfListingGroup", { n: gi + 1, count: g.length }) : t("sfListing", { n: gi + 1 })}</span>
                  <span style={sx("font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums")}>{worth != null ? kr(worth) : "–"}</span>
                </div>
                <div style={sx("display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px")}>
                  {g.map((key) => {
                    const it = itemOf.get(key);
                    if (!it) return null;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-label={it.name}
                        onPointerDown={onCardDown(key)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (Date.now() - dragged.current < 400) return;
                          setPick((p) => (p === key ? null : key));
                        }}
                        style={{ flex: "none", width: 60, height: 84, borderRadius: 6, overflow: "hidden", touchAction: "none", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none", opacity: dragKey === key ? 0.25 : 1, transform: pick === key ? "translateY(-5px)" : "none", boxShadow: `0 0 0 2px ${pick === key ? TQ : LINE_OFF}, 0 6px 14px rgba(0,0,0,0.5)`, transition: "transform .2s cubic-bezier(.22,1,.36,1), opacity .15s" }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={it.imageUrl ?? it.photo ?? ""} alt="" draggable={false} style={{ ...sx("display: block; width: 100%; height: 100%; object-fit: cover; pointer-events: none"), objectFit: fitOf(it) }} />
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {!!moving && fromIndex >= 0 && groups[fromIndex].length > 1 && (
            <button
              type="button"
              data-sell-zone="N"
              onClick={() => {
                if (pick) dropCard(pick, "N");
              }}
              style={{ ...sx("width: 100%; height: 64px; border-radius: 18px; display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 15px; font-weight: 600; color: #d4d4d8; border: 1px dashed #2dd4bf"), background: dragOver === "N" ? "rgba(45,212,191,0.14)" : "transparent" }}
            >
              <Plus size={18} />
              <span>{t("sfOwnListing")}</span>
            </button>
          )}
        </div>
        <div style={sx("position: absolute; left: 20px; right: 20px; bottom: calc(env(safe-area-inset-bottom) + 34px)")}>
          <button type="button" onClick={() => toList(groups)} style={sx("width: 100%; height: 54px; border-radius: 27px; font-size: 16px; font-weight: 600; background: #fafafa; color: #0a0a0b")}>
            {t("sfContinue", { count: groups.length })}
          </button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={ghostRef} src={dragKey ? (itemOf.get(dragKey)?.imageUrl ?? itemOf.get(dragKey)?.photo ?? "") : undefined} alt="" aria-hidden="true" draggable={false} style={{ ...sx("position: absolute; left: 0; top: 0; z-index: 5; width: 60px; height: 84px; object-fit: cover; border-radius: 6px; pointer-events: none; box-shadow: 0 0 0 2px #2dd4bf, 0 16px 32px rgba(0,0,0,0.65); will-change: transform"), display: dragKey ? "block" : "none" }} />
        <div ref={groupsDimRef} aria-hidden="true" className="pointer-events-none transition-opacity duration-[400ms]" style={{ position: "absolute", inset: 0, zIndex: 6, background: "#000000", opacity: listOn ? 0.4 : 0 }} />
      </div>

      {/* ===== LISTAN ===== */}
      <div
        ref={listRef}
        aria-hidden={!(open && listOn)}
        className={PAGE_CLASS}
        style={{ position: "absolute", inset: 0, zIndex: 20, background: "#000000", touchAction: "pan-y", transform: open && listOn ? PAGE_REST : PAGE_OUT, boxShadow: open && listOn ? "-18px 0 40px rgba(0,0,0,0.6)" : "none", pointerEvents: open && listOn ? "auto" : "none" }}
      >
        <BackCircle label={t("sfBack")} onTap={listBack} />
        <PageTitle>{t("sfTitle")}</PageTitle>
        <div className="[scrollbar-width:none]" style={sx("position: absolute; left: 0; right: 0; top: calc(env(safe-area-inset-top) + 60px); bottom: calc(env(safe-area-inset-bottom) + 132px); overflow-y: auto; touch-action: pan-y; box-sizing: border-box; padding: 0 20px 20px")}>
          {[
            // Kortens frakt och de förseglades frakt är två val; bara de som behövs visas.
            ...(cardListings.length > 0 || sealedListings.length === 0 ? [{ key: "frakt", label: t("sfShipping"), value: shipText(shared) + (ownCount(cardListings) ? ` · ${t("sfWithOwn", { count: ownCount(cardListings) })}` : ""), open: () => openSub("frakt", null) }] : []),
            ...(sealedListings.length > 0 ? [{ key: "fraktS", label: cardListings.length > 0 ? t("sfShippingSealed") : t("sfShipping"), value: shipText(sharedSealed) + (ownCount(sealedListings) ? ` · ${t("sfWithOwn", { count: ownCount(sealedListings) })}` : ""), open: () => openSub("frakt", SEALED_SCOPE) }] : []),
            { key: "mer", label: t("sfMore"), value: moreValue, open: () => openSub("mer", null) },
          ].map((r) => (
            <button key={r.key} type="button" onClick={r.open} style={sx("width: 100%; height: 54px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #232327; text-align: left")}>
              <span style={sx("flex: none; width: 92px; font-size: 14px; color: #a1a1aa")}>{r.label}</span>
              <span style={sx("flex: 1; min-width: 0; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums")}>{r.value}</span>
              <Chevron />
            </button>
          ))}
          {queue.map((l) => {
            const d = draftOf(l.id);
            const cards = cardsOf(l);
            const up = !!listed[l.id];
            const busy = !!batch && batch.ids[batch.at] === l.id && !up;
            const on = !off[l.id];
            const stack = cards.slice(0, 3);
            const wordStyle = sx("height: 34px; font-size: 13px; font-weight: 500; white-space: nowrap; color: #d4d4d8; text-decoration: underline; text-decoration-color: rgba(255,255,255,0.3); text-underline-offset: 4px; font-variant-numeric: tabular-nums");
            const grading = gradingLabel(d.co, d.grade);
            const noPhoto = d.images.length === 0;
            return (
              <div key={l.id} style={sx("border-bottom: 1px solid #232327")}>
                <div style={sx("display: flex; align-items: center; gap: 10px; min-height: 104px")}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={on ? t("sfTickRemove", { name: nameOf(l) }) : t("sfTickAdd", { name: nameOf(l) })}
                    onClick={() => {
                      if (batch || up) return;
                      setOff((prev) => {
                        const next = { ...prev };
                        if (next[l.id]) delete next[l.id];
                        else next[l.id] = true;
                        return next;
                      });
                    }}
                    style={sx("flex: none; width: 44px; height: 44px; margin-left: -10px; display: flex; align-items: center; justify-content: center")}
                  >
                    <Tick on={on} />
                  </button>
                  <div style={{ position: "relative", flex: "none", width: 52, height: 73, margin: `0 ${stack.length > 1 ? 8 : 0}px 0 -6px`, opacity: on ? 1 : 0.4 }}>
                    {stack.map((c, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={c.key} src={c.imageUrl ?? c.photo ?? ""} alt="" style={{ ...sx("position: absolute; inset: 0; width: 52px; height: 73px; object-fit: cover; border-radius: 5px; box-shadow: 0 3px 8px rgba(0,0,0,0.5)"), objectFit: fitOf(c), transform: stack.length === 1 ? "none" : `translateX(${i * 7 - 7}px) rotate(${[-7, 0, 7][i]}deg)` }} />
                    ))}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", opacity: on ? 1 : 0.4 }}>
                    <span style={sx("font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{nameOf(l)}</span>
                    <div style={sx("display: flex; flex-wrap: wrap; column-gap: 11px")}>
                      {cards.length > 1 && !up && !batch && (
                        <button
                          type="button"
                          onClick={() => {
                            const index = queue.findIndex((q) => q.id === l.id);
                            setQueue(listingsFromGroups(splitGroup(queue.map((q) => q.keys), index)));
                          }}
                          style={{ ...wordStyle, fontWeight: 600, color: "#fafafa" }}
                        >
                          {t("sfSplit")}
                        </button>
                      )}
                      <button type="button" onClick={() => openSub("skick", l.id)} style={wordStyle}>
                        {condText(l, d.cond)}
                        {grading ? ` · ${grading}` : ""}
                      </button>
                      <button type="button" onClick={() => openSub("bilder", l.id)} style={noPhoto ? { ...wordStyle, fontWeight: 700, color: "#fafafa" } : wordStyle}>
                        {noPhoto ? t("sfTakePhoto") : t("sfPhotos", { count: d.images.length })}
                      </button>
                      {copiesOf(l) && !up && (
                        <button type="button" onClick={() => openSub("ex", l.id)} style={wordStyle}>
                          {t("sfCopiesOf", { count: countOf(l), total: copiesOf(l)!.length })}
                        </button>
                      )}
                      <button type="button" onClick={() => openSub("text", l.id)} style={wordStyle}>
                        {t("sfText")}
                      </button>
                    </div>
                  </div>
                  {up ? (
                    <span className="animate-[scanv2-chip_0.3s_ease-out_both]" style={sx("flex: none; font-size: 15px; font-weight: 600; color: #2dd4bf")}>{t("sfUp")}</span>
                  ) : busy ? (
                    <span style={{ flex: "none", marginRight: 12, display: "flex" }} aria-label={t("sfPutting", { done: (batch?.at ?? 0) + 1, total: batch?.ids.length ?? 0 })}>
                      <Spinner />
                    </span>
                  ) : (
                    <div style={{ flex: "none", display: "flex", flexDirection: "column", alignItems: "flex-end", opacity: on ? 1 : 0.4 }}>
                      <button type="button" onClick={() => openSub("pris", l.id)} style={sx("height: 44px; padding: 0 12px; border-radius: 22px; font-size: 15px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1)")}>
                        {d.price ? kr(Math.round(Number(d.price))) : "–"}
                      </button>
                      <button type="button" onClick={() => patchDraft(l.id, { type: d.type === "AUCTION" ? "BUY_NOW" : "AUCTION" })} style={{ ...wordStyle, height: 30, marginBottom: -8 }}>
                        {d.type === "AUCTION" ? t("sfAuctionDays", { days: d.days }) : t("sfBuyNow")}
                      </button>
                      {d.ship && (
                        <button type="button" onClick={() => openSub("frakt", l.id)} style={sx("height: 28px; margin: 4px 0 -8px; display: flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; white-space: nowrap; color: #fafafa; font-variant-numeric: tabular-nums")}>
                          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" style={sx("flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round")}>
                            <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a1.6 1.6 0 1 0 0-.01M17.5 19a1.6 1.6 0 1 0 0-.01" />
                          </svg>
                          <span style={sx("text-decoration: underline; text-decoration-color: rgba(255,255,255,0.3); text-underline-offset: 4px")}>{shipText(d.ship)}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {errors[l.id] && <div role="alert" style={sx("padding: 0 0 12px 34px; font-size: 13px; line-height: 1.4; color: #fca5a5")}>{errors[l.id]}</div>}
              </div>
            );
          })}
        </div>
        <div style={sx("position: absolute; left: 0; right: 0; bottom: 0; padding: 12px 20px calc(env(safe-area-inset-bottom) + 34px); background: #000000; border-top: 1px solid #232327")}>
          <div style={sx("display: flex; align-items: baseline; justify-content: space-between; gap: 12px")}>
            <span style={sx("font-size: 13px; color: #a1a1aa")}>
              {t("sfSum", { count: included.length })}
              {missingPhoto.length > 0 ? ` · ${t("sfSumMissing", { count: missingPhoto.length })}` : ""}
            </span>
            <span style={sx("font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums")}>{included.length ? t("sfPlusShipping", { sum: kr(sumKr) }) : "–"}</span>
          </div>
          <button type="button" onClick={() => void putUp()} style={{ ...sx("width: 100%; height: 54px; margin-top: 10px; border-radius: 27px; font-size: 16px; font-weight: 600; background: #fafafa; color: #0a0a0b"), opacity: batch ? 0.6 : included.length ? 1 : 0.45 }}>
            {batch ? t("sfPutting", { done: Math.min(batch.at + 1, batch.ids.length), total: batch.ids.length }) : included.length === 0 ? t("sfPickOne") : t("sfPut", { count: included.length })}
          </button>
        </div>
      </div>

      {/* ===== ARKET FÖR ETT VAL ===== */}
      <V2Sheet
        open={open && subOpen && !!sub}
        title={subTitle}
        closeLabel={t("sfDone")}
        keyboardLift
        onClose={() => setSubOpen(false)}
        kicker={sub?.name === "frakt" && subId === SEALED_SCOPE ? t("sfShipSealedKicker") : sub?.name === "frakt" && !subId ? t("sfShipAllKicker") : sub?.name === "mer" ? t("sfTitle") : subListing ? nameOf(subListing) : undefined}
      >
        {sub?.name === "pris" && subId && subDraft && subListing && (
          <div>
            <div style={sx("border-bottom: 1px solid #232327")}>
              <Words items={[{ key: "BUY_NOW", label: t("sfBuyNow") }, { key: "AUCTION", label: t("sfAuction") }]} active={subDraft.type} onPick={(k) => patchDraft(subId, { type: k as ListingType })} size={16} gap={20} />
            </div>
            {subDraft.type === "AUCTION" && (
              <div style={sx("display: flex; align-items: center; justify-content: space-between; gap: 10px")}>
                <span style={sx("font-size: 13px; color: #a1a1aa")}>{t("sfDays")}</span>
                <Words items={AUCTION_DURATIONS.map((n) => ({ key: String(n), label: String(n) }))} active={String(subDraft.days)} onPick={(k) => patchDraft(subId, { days: Number(k) })} gap={16} minWidth={28} />
              </div>
            )}
            <div style={sx("display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-top: 12px")}>
              <label htmlFor="sf-pris" style={sx("display: flex; flex-direction: column; gap: 2px; min-width: 0")}>
                <span style={sx("font-size: 13px; color: #a1a1aa")}>{subDraft.type === "AUCTION" ? t("sfStartPrice") : t("sfYourPrice")}</span>
                <span style={sx("display: flex; align-items: baseline; gap: 8px")}>
                  <input
                    id="sf-pris"
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="done"
                    value={subDraft.price}
                    onChange={(e) => {
                      const v = digits(e.target.value, 6);
                      const n = Number(v) || 0;
                      patchDraft(subId, { price: v, step: null, base: n > 0 ? n : marketKr(subListing) });
                    }}
                    style={{ ...sx("height: 52px; padding: 0; background: none; border: 0; outline: none; color: inherit; font: inherit; font-size: 40px; font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums"), width: Math.max(1, subDraft.price.length) * 24 + 6 }}
                  />
                  <span style={sx("font-size: 22px; font-weight: 600; color: #a1a1aa")}>kr</span>
                </span>
              </label>
              {(() => {
                const market = marketKr(subListing);
                if (market == null) return null;
                const on = subDraft.step === 0;
                return (
                  <button type="button" onClick={() => patchDraft(subId, { price: String(market), base: market, step: 0 })} style={{ ...sx("flex: none; height: 44px; padding: 0 14px; margin-bottom: 4px; border-radius: 22px; font-size: 14px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; background: rgba(255,255,255,0.06)"), color: on ? "#fafafa" : "#d4d4d8", border: `1px solid ${on ? TQ : "rgba(255,255,255,0.12)"}` }}>
                    {t("sfMarket", { price: kr(market) })}
                  </button>
                );
              })()}
            </div>
            <Words
              between
              size={14}
              items={[-10, -5, 5, 10, 20].map((p) => ({ key: String(p), label: `${p > 0 ? "+" : "−"}${Math.abs(p)} %` }))}
              active={subDraft.step != null && subDraft.step !== 0 ? String(subDraft.step) : null}
              onPick={(k) => {
                if (subDraft.base == null || subDraft.base <= 0) return;
                patchDraft(subId, { price: String(applyPricePercent(subDraft.base, Number(k))), step: Number(k) });
              }}
            />
            <button type="button" onClick={() => setSub({ name: "frakt", id: subId })} style={sx("width: 100%; height: 56px; margin-top: 8px; display: flex; align-items: center; gap: 12px; border-top: 1px solid #232327; text-align: left")}>
              <span style={sx("flex: none; width: 52px; font-size: 14px; color: #a1a1aa")}>{t("sfShipping")}</span>
              <span style={sx("flex: 1; min-width: 0; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums")}>{subDraft.ship ? shipText(subDraft.ship) : t("sfShipSame", { ship: shipText(baseShipOf(subListing)) })}</span>
              <Chevron />
            </button>
          </div>
        )}

        {sub?.name === "skick" && subId && subDraft && subListing && (
          <div>
            <div style={sx("display: flex; align-items: baseline; justify-content: space-between")}>
              <span style={sx("font-size: 13px; color: #a1a1aa")}>{t("sfCond")}</span>
              <span style={sx("font-size: 15px; font-weight: 600")}>{condText(subListing, subDraft.cond)}</span>
            </div>
            {isSealed(subListing) ? (
              <Words gap={20} items={conditionOptionsFor(false).map((c) => ({ key: c, label: t(`sfCondSealed_${c}` as "sfCondSealed_SEALED") }))} active={subDraft.cond} onPick={(k) => patchDraft(subId, { cond: k })} />
            ) : (
              <Words between minWidth={40} items={conditionOptionsFor(true).map((c) => ({ key: c, label: t(`sfCondShort_${c}`) }))} active={subDraft.cond} onPick={(k) => patchDraft(subId, { cond: k })} />
            )}
            {!isSealed(subListing) && (
              <>
                <button type="button" onClick={() => void gradeWithAi(subId)} style={sx("width: 100%; min-height: 62px; display: flex; align-items: center; gap: 12px; border-top: 1px solid #232327; border-bottom: 1px solid #232327; text-align: left")}>
                  <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px")}>
                    <span style={sx("font-size: 16px; font-weight: 600")}>{t("sfUnsure")}</span>
                    <span style={{ fontSize: 13, lineHeight: 1.35, color: subDraft.aiNote ? TQ : "#a1a1aa" }}>{subDraft.aiNote ?? (aiBusy === subId ? t("sfUnsureBusy") : subDraft.images.length >= 2 ? t("sfUnsureReady") : t("sfUnsureNeedBack"))}</span>
                  </span>
                  {aiBusy === subId ? <Spinner size={20} /> : <Chevron />}
                </button>
                <div style={sx("font-size: 13px; color: #a1a1aa; margin-top: 14px")}>{t("sfGrading")}</div>
                <div style={sx("border-bottom: 1px solid #232327")}>
                  <Words scroll items={[{ key: "", label: t("sfUngraded") }, ...GRADING_ISSUERS.map((g) => ({ key: g as string, label: g as string }))]} active={subDraft.co} onPick={(k) => patchDraft(subId, k ? { co: k } : { co: "", grade: "" })} />
                </div>
                {subDraft.co && <Words scroll gap={6} minWidth={34} items={GRADES.map((g) => ({ key: g as string, label: g as string }))} active={subDraft.grade || null} onPick={(k) => patchDraft(subId, { grade: k })} />}
              </>
            )}
          </div>
        )}

        {sub?.name === "bilder" && subId && subDraft && subListing && (
          <div>
            <div style={sx("display: flex; align-items: baseline; justify-content: space-between")}>
              <span style={sx("font-size: 13px; color: #a1a1aa")}>{t("sfPhotosTitle")}</span>
              <span style={sx("font-size: 13px; color: #a1a1aa; font-variant-numeric: tabular-nums")}>{t("sfPhotosCount", { count: subDraft.images.length })}</span>
            </div>
            <div className="[scrollbar-width:none]" style={sx("display: flex; gap: 10px; margin: 8px -20px 0; padding: 0 20px; overflow-x: auto")}>
              {subDraft.images.map((src, i) => {
                const many = cardsOf(subListing).length > 1;
                const label = many && i < cardsOf(subListing).length ? t("sfCardN", { n: i + 1 }) : !many && i === 0 ? t("sfFront") : !many && i === 1 ? t("sfBack2") : String(i + 1);
                return (
                  <div key={i} style={sx("position: relative; flex: none; width: 92px; height: 128px; border-radius: 14px; overflow: hidden; background: #2c2c30")}>
                    <button type="button" aria-label={label} onClick={() => setLightbox(i)} style={sx("position: absolute; inset: 0; width: 100%; height: 100%")}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={src} alt="" style={sx("width: 100%; height: 100%; object-fit: cover")} />
                    </button>
                    <span style={sx("position: absolute; left: 6px; bottom: 6px; height: 22px; padding: 0 8px; border-radius: 11px; display: flex; align-items: center; font-size: 11px; font-weight: 600; background: rgba(12,12,14,0.78); pointer-events: none")}>{label}</span>
                    <button type="button" aria-label={t("sfRemovePhoto")} onClick={() => patchDraft(subId, { images: subDraft.images.filter((_, j) => j !== i), aiNote: null })} style={sx("position: absolute; top: 2px; right: 2px; width: 44px; height: 44px; display: flex; align-items: flex-start; justify-content: flex-end; padding: 4px")}>
                      <span style={sx("width: 26px; height: 26px; border-radius: 13px; display: flex; align-items: center; justify-content: center; background: rgba(12,12,14,0.78)")}>
                        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={sx("fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round")}>
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </span>
                    </button>
                  </div>
                );
              })}
              {subDraft.images.length < 12 && (
                <button type="button" onClick={() => fileRef.current?.click()} style={sx("flex: none; width: 92px; height: 128px; border-radius: 14px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; font-size: 13px; font-weight: 600; color: #d4d4d8; background: rgba(255,255,255,0.05); border: 1px dashed rgba(255,255,255,0.24)")}>
                  <Plus size={22} />
                  <span>{subDraft.images.length === 0 ? t("sfFront") : subDraft.images.length === 1 && cardsOf(subListing).length === 1 ? t("sfBack2") : t("sfAddPhoto")}</span>
                </button>
              )}
            </div>
            {frameAllowed && (
              <div style={sx("margin-top: 14px")}>
                <Switch label={t("sfFrameSwitch")} sub={t("sfFrameSub")} on={frameOn} onTap={() => setFrameOn((v) => !v)} />
                {frameOn && framePreview && framePreview.src === subDraft.images[0] && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={framePreview.url} alt={t("sfFramePreview")} style={sx("display: block; width: 160px; height: 160px; margin-top: 12px; border-radius: 12px")} />
                )}
              </div>
            )}
          </div>
        )}

        {sub?.name === "frakt" && (
          <div>
            {shipId && (
              <Switch
                label={t("sfShipSameSwitch")}
                sub={shipText(baseShipOf(shipListing))}
                on={!shipOwn}
                onTap={() => patchDraft(shipId, { ship: shipOwn ? null : { ...baseShipOf(shipListing), picks: [...baseShipOf(shipListing).picks] } })}
              />
            )}
            {(!shipId || shipOwn) && (
              <>
                {shipSel.weightKg != null && (
                  <div style={sx("display: flex; align-items: center; justify-content: space-between; height: 44px")}>
                    <span style={sx("font-size: 14px; color: #a1a1aa")}>{t("sfWeight", { weight: weightLabel(shipSel.weightKg), size: tc(`sellSize${shipSel.pkg}` as "sellSizeSMALL") })}</span>
                    <button type="button" onClick={() => setShowWeights((v) => !v)} style={sx("height: 44px; font-size: 14px; font-weight: 600; color: #d4d4d8")}>
                      {showWeights ? t("sfDone") : t("sfChange")}
                    </button>
                  </div>
                )}
                {showWeights && shipSpans.length > 0 && (
                  <>
                    <Words
                      scroll
                      gap={16}
                      size={14}
                      items={shipSpans.map((sp) => ({ key: String(sp.weightKg), label: weightLabel(sp.weightKg) }))}
                      active={String(shipSel.weightKg)}
                      onPick={(k) => {
                        const next = shipSpans.find((sp) => String(sp.weightKg) === k);
                        if (!next) return;
                        const fitting = optionsForPackage(next.options, shipSel.pkg);
                        setShip({ weightKg: next.weightKg, picks: fitting[0] ? [fitting[0]] : [] });
                      }}
                    />
                    <Words
                      gap={20}
                      size={14}
                      items={PACKAGE_SIZE_KEYS.map((p) => ({ key: p, label: tc(`sellSize${p}` as "sellSizeSMALL") }))}
                      active={shipSel.pkg}
                      onPick={(k) => {
                        const pkg = k as PackageSize;
                        const allowed = span ? optionsForPackage(span.options, pkg) : [];
                        setShip({ pkg, picks: shipSel.picks.filter((p) => allowed.some((o) => shipKey(o) === shipKey(p))) });
                      }}
                    />
                  </>
                )}
                <div style={sx("border-top: 1px solid #232327")}>
                  {spanOptions.map((o) => {
                    const on = shipSel.picks.some((p) => shipKey(p) === shipKey(o));
                    return (
                      <button
                        key={shipKey(o)}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setShip({ picks: on ? shipSel.picks.filter((p) => shipKey(p) !== shipKey(o)) : [...shipSel.picks, o] })}
                        style={sx("width: 100%; min-height: 58px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #232327; text-align: left")}
                      >
                        <Tick on={on} />
                        <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px")}>
                          <span style={{ fontSize: 16, fontWeight: 600, color: on ? "#fafafa" : "#d4d4d8" }}>{providerName(o.provider)}</span>
                          <span style={sx("font-size: 12px; line-height: 1.3; color: #a1a1aa")}>{shipMeta(o)}</span>
                        </span>
                        <span style={{ flex: "none", fontSize: 16, fontWeight: 600, fontVariantNumeric: "tabular-nums", color: on ? "#fafafa" : "#d4d4d8" }}>{kr(o.priceKr)}</span>
                      </button>
                    );
                  })}
                  <button type="button" aria-pressed={shipSel.own} onClick={() => setShip({ own: !shipSel.own })} style={sx("width: 100%; min-height: 58px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #232327; text-align: left")}>
                    <Tick on={shipSel.own} />
                    <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px")}>
                      <span style={{ fontSize: 16, fontWeight: 600, color: shipSel.own ? "#fafafa" : "#d4d4d8" }}>{t("sfOwnShipping")}</span>
                      <span style={sx("font-size: 12px; line-height: 1.3; color: #a1a1aa")}>{t("sfOwnShippingSub")}</span>
                    </span>
                    <span style={sx("flex: none; font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums")}>{shipSel.own ? kr(Math.round(Number(shipSel.ownKr) || 0)) : ""}</span>
                  </button>
                </div>
                {shipSel.own && (
                  <label htmlFor="sf-egen" style={sx("display: flex; align-items: center; justify-content: space-between; height: 56px")}>
                    <span style={sx("font-size: 14px; color: #a1a1aa")}>{t("sfOwnShippingKr")}</span>
                    <input id="sf-egen" type="text" inputMode="numeric" value={shipSel.ownKr} onChange={(e) => setShip({ ownKr: digits(e.target.value, 4) })} style={sx("width: 96px; height: 44px; box-sizing: border-box; padding: 0 14px; border-radius: 14px; text-align: right; color: inherit; font: inherit; font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12)")} />
                  </label>
                )}
              </>
            )}
          </div>
        )}

        {sub?.name === "text" && subId && subListing && (
          <textarea
            aria-label={t("sfTextTitle")}
            value={textOf(subListing)}
            onChange={(e) => patchDraft(subId, { text: e.target.value })}
            style={sx("display: block; width: 100%; height: 168px; box-sizing: border-box; padding: 14px 16px; border-radius: 16px; font: inherit; font-size: 15px; line-height: 1.45; color: inherit; resize: none; outline: none; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12)")}
          />
        )}

        {sub?.name === "ex" && subId && subDraft && subListing && (
          <div>
            <div style={sx("font-size: 13px; color: #a1a1aa")}>{subDraft.copies.length > 1 ? t("sfCopiesMany", { count: subDraft.copies.length }) : t("sfCopiesOne")}</div>
            <div style={sx("margin-top: 8px; border-top: 1px solid #232327")}>
              {(copiesOf(subListing) ?? []).map((c) => {
                const on = subDraft.copies.includes(c.key);
                const date = c.purchaseDate ?? c.addedAt;
                return (
                  <button key={c.key} type="button" aria-pressed={on} disabled={c.listed} onClick={() => toggleCopy(subId, c.key)} style={{ ...sx("width: 100%; min-height: 62px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid #232327; text-align: left"), opacity: c.listed ? 0.4 : 1 }}>
                    <Tick on={on} />
                    <span style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px")}>
                      {/* Saknat pris är "inget inköpspris", ALDRIG 0 kr. */}
                      <span style={sx("font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums")}>{c.purchasePrice != null ? t("sfCopyBought", { price: kr(Math.round(c.purchasePrice / 100)) }) : tc("sellLotNoPrice")}</span>
                      {date && <span style={sx("font-size: 13px; color: #a1a1aa")}>{c.purchaseDate ? formatDate(date, locale) : tc("sellLotAdded", { date: formatDate(date, locale) })}</span>}
                    </span>
                    {c.listed && <span style={sx("flex: none; font-size: 14px; color: #a1a1aa")}>{tc("sellCopyListed")}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {sub?.name === "mer" && (
          <div>
            {props.communityV2 && <Switch label={t("sfForum")} on={forum} onTap={() => setForum((v) => !v)} />}
            <Switch label={t("sfVat")} on={vatOn} onTap={() => setVatOn((v) => !v)} />
            {vatOn && (
              <div style={sx("display: flex; align-items: center; justify-content: space-between")}>
                <Words gap={20} items={VAT_RATES.map((r) => ({ key: String(r), label: `${r} %` }))} active={String(vatRate)} onPick={(k) => setVatRate(Number(k))} />
                <span style={sx("font-size: 13px; color: #a1a1aa; font-variant-numeric: tabular-nums")}>{t("sfVatOf", { amount: kr(vatShareKr(sumKr, vatRate)) })}</span>
              </div>
            )}
          </div>
        )}

        <button type="button" onClick={() => setSubOpen(false)} style={sx("width: 100%; height: 54px; margin-top: 16px; border-radius: 27px; font-size: 16px; font-weight: 600; background: #fafafa; color: #0a0a0b")}>
          {t("sfDone")}
        </button>
      </V2Sheet>
      <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void (subId ? addFiles(subId, Array.from(e.target.files ?? [])) : undefined)} />
      <ImageLightbox
        images={(subDraft?.images ?? []).map((src, i) => ({ url: src, alt: String(i + 1) }))}
        index={open && sub?.name === "bilder" && lightbox != null && lightbox < (subDraft?.images.length ?? 0) ? lightbox : null}
        onIndexChange={setLightbox}
        onClose={() => setLightbox(null)}
      />

      {/* ===== INGET TRADERA-KONTO KOPPLAT ===== */}
      <V2Sheet open={open && connect} title={t("sfConnectTitle")} closeLabel={t("sfNotNow")} onClose={() => setConnect(false)} kicker={t("sfTitle")}>
        <div style={sx("font-size: 15px; line-height: 1.45; color: #d4d4d8")}>{t("sfConnectLead")}</div>
        <Link href="/installningar/kopplingar" style={sx("width: 100%; height: 54px; margin-top: 18px; border-radius: 27px; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: 600; background: #fafafa; color: #0a0a0b")}>
          {t("sfConnect")}
        </Link>
        <button type="button" onClick={() => setConnect(false)} style={sx("width: 100%; height: 44px; margin-top: 4px; font-size: 15px; font-weight: 500; color: #d4d4d8")}>
          {t("sfNotNow")}
        </button>
      </V2Sheet>

      {/* ===== ALLT UPPE ===== */}
      {open && done && (
        <div className="animate-[scanv2-face_0.3s_ease-out_both]" style={sx("position: absolute; inset: 0; z-index: 70; background: #050506")}>
          <div style={sx("position: absolute; left: 0; right: 0; top: 190px; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 0 28px")}>
            <div style={sx("position: relative; width: 190px; height: 150px")}>
              {doneKeys.slice(0, 3).reverse().map((l, i, a) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={l.id} src={cardsOf(l)[0]?.imageUrl ?? cardsOf(l)[0]?.photo ?? ""} alt="" style={{ ...sx("position: absolute; top: 8px; width: 94px; height: 131px; object-fit: cover; border-radius: 7px; box-shadow: 0 10px 22px rgba(0,0,0,0.6)"), objectFit: fitOf(cardsOf(l)[0]), left: a.length === 1 ? 48 : a.length === 2 ? 26 + i * 44 : 4 + i * 44, transform: `rotate(${a.length === 1 ? -1 : [-8, 4, -1][i]}deg)` }} />
              ))}
              <span aria-hidden="true" className="animate-[scanv2-chip_0.45s_0.15s_cubic-bezier(.22,1,.36,1)_both]" style={sx("position: absolute; right: -6px; bottom: -6px; width: 52px; height: 52px; border-radius: 26px; display: flex; align-items: center; justify-content: center; background: #2dd4bf; box-shadow: 0 0 0 5px #050506")}>
                <Check size={26} width={2.6} />
              </span>
            </div>
            <div style={sx("font-size: 32px; font-weight: 700; letter-spacing: -0.03em; line-height: 1.1; margin-top: 26px")}>{doneKeys.length === 1 ? t("sfDoneOne") : t("sfDoneMany", { count: doneKeys.length })}</div>
            <div style={sx("font-size: 17px; color: #d4d4d8; margin-top: 8px; font-variant-numeric: tabular-nums")}>
              {kr(doneKeys.reduce((s, l) => s + (Math.round(Number(draftOf(l.id).price)) || 0), 0))}
              {" · "}
              {doneAuctions === 0 ? t("sfBuyNow") : doneAuctions === doneKeys.length ? t("sfAuction") : t("sfDoneMixed", { buy: doneKeys.length - doneAuctions, auction: doneAuctions })}
            </div>
            <div style={sx("font-size: 14px; line-height: 1.45; color: #a1a1aa; margin-top: 12px")}>{props.source === "collection" ? t("sfDoneNoteCollection") : t("sfDoneNote")}</div>
          </div>
          <div style={sx("position: absolute; left: 20px; right: 20px; bottom: calc(env(safe-area-inset-bottom) + 34px)")}>
            <button type="button" onClick={closeAll} style={sx("width: 100%; height: 54px; border-radius: 27px; font-size: 16px; font-weight: 600; background: #fafafa; color: #0a0a0b")}>
              {t("sfDoneClose")}
            </button>
            {doneKeys[0] && (
              <a href={listed[doneKeys[0].id]} target="_blank" rel="noopener noreferrer" style={sx("width: 100%; height: 52px; margin-top: 10px; border-radius: 26px; display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 600; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.1)")}>
                {doneKeys.length === 1 ? t("sfDoneViewOne") : t("sfDoneView")}
              </a>
            )}
          </div>
        </div>
      )}

      <div role="status" className="pointer-events-none transition-opacity duration-200" style={{ ...sx("position: absolute; left: 50%; bottom: calc(env(safe-area-inset-bottom) + 128px); z-index: 80; transform: translateX(-50%); height: 40px; padding: 0 16px; border-radius: 20px; display: flex; align-items: center; white-space: nowrap; font-size: 14px; font-weight: 600; background: #fafafa; color: #0a0a0b"), opacity: toast ? 1 : 0 }}>
        {toast}
      </div>
    </div>
  );
}

export { listingId };
