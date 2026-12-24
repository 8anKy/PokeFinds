"use client";

/**
 * SAMLINGEN — canvasens rad "Samlingen", ägarbeslut 2026-12-01:
 * upplägg B-2 (pärmen som en knapp, tre kort i bredd, vinsten uppe vid värdet), kortets ark,
 * favoritstjärnan och vinsten per kort (kr + procent).
 *
 * ⛔ HELA YTAN RITAS HÄR, telefon och bred skärm (lg: pärmarna i en vänsterspalt, värdet bredvid
 *    kurvan, sex kort i bredd, arken som en panel till höger — sajtens sidhuvud är orört). Den gamla
 *    vyn är borttagen sedan 2026-12-01; det finns ingen andra yta att hålla i takt.
 * ⛔ Logiken är den gamla: poster grupperas med `groupCollectionLots`, sökningen är
 *    `filterCollectionRows`, exemplaren viks ihop med `planCopyEdits` (i kortets ark), pärmarna
 *    skrivs mot samma API. Bara ytan är ny.
 * ⛔ Färgerna står som literaler med flit: de är tavlans, inte temats.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { apiFetch, ApiError } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import { formatPercent } from "@/lib/format";
import { PriceChartLazy } from "@/components/features/price-chart-lazy";
import { GradedSlab } from "@/components/features/graded-slab";
import { ShareCardPanel } from "@/components/features/share-card-panel";
import { SamlingSheet as V2Sheet, SamlingSheetLayer, useIsWide } from "./samling-v2-panel";
import { renderCollectionShareCard } from "@/lib/share-card";
import { shareChangeOverDays, shareChartWindow } from "@/lib/share-card-data";
import { collectionGrading, gradeNumber } from "@/lib/graded-slab";
import { openProductOverlay } from "@/lib/product-overlay-open";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { slabPaywallOptions } from "@/lib/slab-preview";
import { hapticTick } from "@/lib/haptics";
import { invalidatePortfolios, setLastPortfolioId, type PortfolioSummary } from "@/lib/portfolios-client";
import { useCommunityV2 } from "@/lib/use-community-v2";
import { VALUE_SOURCE_COOKIE, type ValueSource } from "@/lib/tradera-value";
import type { SellItem } from "@/components/features/sell-sheet";
import type { SetPortfolioRow } from "@/services/set-portfolio";
import type { SaleRow } from "@/services/sales";
import type { CollectionRow } from "./collection-row";
import { groupCollectionLots, groupProfit, groupUnitValue } from "./profit";
import { filterCollectionRows, sortCollectionGroups, type CollectionSort } from "./collection-filter";
import { SET_SORTS, sortSetRows, type SetMeasure, type SetSort } from "./set-progress-sort";
import { toSellItem } from "./sell-item";
import { SamlingCardSheet } from "./samling-v2-card-sheet";
import { STAR_PATH, v2Price as formatPrice } from "./samling-v2-logic";

const RETURN_TAB_KEY = "scoutr:samling-return-tab";
/** Valet sparas i en kaka i ett år; servern räknar hela samlingen i den källan (lib/tradera-value). */
function storeValueSource(v: ValueSource) {
  document.cookie = `${VALUE_SOURCE_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
}
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
function markReturnToSets() {
  try {
    sessionStorage.setItem(RETURN_TAB_KEY, "set");
  } catch {
    /* privat läge */
  }
}

const TQ = "#2dd4bf";
const GREY = "#a1a1aa";
const LONG_PRESS_MS = 450;
const GLASS = "border border-white/[0.12] bg-[rgba(30,30,34,0.72)]";
const WHITE_BTN = "rounded-full bg-[#fafafa] font-semibold text-[#0a0a0b]";
const GLASS_BTN = "rounded-full border border-white/10 bg-white/[0.08] font-semibold";

const SellFlow = dynamic(() => import("@/components/features/scanner-v2-sell").then((m) => m.ScanSellFlow), { ssr: false });

type V2Sort = CollectionSort | "favorites";
const SORTS: readonly V2Sort[] = ["recent", "value", "name", "quantity", "favorites"];
const RANGES = [
  { key: "1v", label: "range1w", days: 7, period: "periodWeek" },
  { key: "1m", label: "range1m", days: 30, period: "periodMonth" },
  { key: "3m", label: "range3m", days: 90, period: "period3m" },
  { key: "6m", label: "range6m", days: 183, period: "period6m" },
  { key: "max", label: "rangeMax", days: null, period: "periodStart" },
] as const;

function cutoff(lastDate: string, days: number): string {
  const d = new Date(`${lastDate}T00:00:00`);
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const lotsOldestFirst = (lots: readonly CollectionRow[]) => {
  const when = (l: CollectionRow) => l.purchaseDate ?? l.addedAt ?? "￿";
  return [...lots].sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
};
const signKr = (ore: number) => `${ore < 0 ? "−" : "+"}${formatPrice(Math.abs(ore))}`;
/** Procent med FAST mellanslag: tecknet får aldrig hamna på en egen rad. */
const pctText = (value: number) => formatPercent(value).replace(/\s%$/, "\u00a0%");
/**
 * Sålt-flikens nyckeltal. Samma räkning som `salesSummary` i services/sales — den filen drar in
 * databasen och får inte importeras i en klientkomponent, därför står aritmetiken här.
 */
function soldSummary(sales: readonly SaleRow[]) {
  let totalSaleOre = 0;
  let totalCostOre = 0;
  let resultOre = 0;
  let bestResultOre: number | null = null;
  for (const s of sales) {
    totalSaleOre += s.salePriceOre;
    if (s.purchasePriceOre != null) {
      totalCostOre += s.purchasePriceOre;
      const r = s.salePriceOre - s.purchasePriceOre;
      resultOre += r;
      if (bestResultOre == null || r > bestResultOre) bestResultOre = r;
    }
  }
  return { count: sales.length, totalSaleOre, totalCostOre, resultOre, bestResultOre };
}

export interface SamlingV2Props {
  /** Värdekällan som sidan räknades i (Pro-växeln Cardmarket/Tradera, 2026-12-05). */
  valueSource?: ValueSource;
  rows: CollectionRow[];
  portfolios: PortfolioSummary[];
  selectedPortfolioId: string | null;
  canCreatePortfolio: boolean;
  isPro: boolean;
  totalValue: number;
  itemCount: number;
  chart: { date: string; price: number }[];
  /** Vinsten räknas bara på poster med inköpspris. `excluded` = poster utan. */
  profit: { has: boolean; amount: number; cost: number; excluded: number };
  /** Korten som lyft mest i KRONOR senaste veckan (redan sållade: `pickMovers`). `gain` = lyftet per styck i öre. */
  movers: { id: string; name: string; imageUrl: string | null; value: number | null; percent: number; gain: number; slug: string | null }[];
  shareTop: { imageUrl: string | null; fallbackImageUrl: string | null; shape: "card" | "box" }[];
  setRows: SetPortfolioRow[];
  sales: SaleRow[];
  /** CSV-importen är öppen (`COLLECTION_IMPORT_PUBLIC`). */
  importEnabled?: boolean;
}

function Chevron({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
function CheckMark({ on, color = TQ, size = 22 }: { on: boolean; color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" style={{ fill: "none", stroke: color, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", opacity: on ? 1 : 0 }}>
      <path d="m5 12 5 5 9-10" />
    </svg>
  );
}
function Plus({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" }}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function Lock({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" }}>
      <path d="M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11" />
    </svg>
  );
}
/** Ord med tunn turkos linje under det valda. */
function Word(props: { on: boolean; onClick: () => void; children: React.ReactNode; size?: number; className?: string }) {
  return (
    <button type="button" onClick={props.onClick} aria-pressed={props.on} className={`flex h-11 items-center gap-1 font-semibold ${props.className ?? ""}`} style={{ fontSize: props.size ?? 16, color: props.on ? "#fafafa" : GREY }}>
      <span className="pb-[5px]" style={{ borderBottom: `2px solid ${props.on ? TQ : "transparent"}` }}>
        {props.children}
      </span>
    </button>
  );
}

type SheetKind = "binder" | "manage" | "new" | "move" | "sort" | "setsort" | "profit" | "share";

export function SamlingV2(props: SamlingV2Props) {
  const t = useTranslations("CollectionV2");
  const tc = useTranslations("Collection");
  const tp = useTranslations("Portfolios");
  const tset = useTranslations("SetProgress");
  const tshare = useTranslations("ShareCard");
  const ts = useTranslations("Scanner");
  const router = useRouter();
  const valueSource: ValueSource = props.valueSource ?? "cardmarket";
  const [sourcePending, startSourceSwitch] = useTransition();
  // Cardmarket ↔ Tradera: hela sidan räknas om på servern (totalen, korten, vinsten, grafen).
  // Gratiskontot: Tradera öppnar Pro-arket (ägarbeslut 2026-12-05).
  function pickValueSource(next: ValueSource) {
    if (next === valueSource) return;
    if (next === "tradera" && !props.isPro) {
      openPaywallOrNavigate(router, { source: "collection-tradera-value" });
      return;
    }
    storeValueSource(next);
    startSourceSwitch(() => router.refresh());
  }
  const { toast } = useToast();
  const communityV2 = useCommunityV2();
  const { rows, portfolios, isPro } = props;

  const many = portfolios.length > 1;
  const selected = portfolios.find((p) => p.id === props.selectedPortfolioId) ?? null;
  const defaultPortfolioId = portfolios.find((p) => p.isDefault)?.id ?? null;

  const [tab, setTab] = useState<"samling" | "set" | "salt">("samling");
  // ⛔ Tillbaka från ett set (svep eller bakåtcirkeln) ska landa på SET-fliken igen, inte på
  //    samlingen (ägaren 2026-12-05). Fliken är lokalt tillstånd och sidan monteras om vid
  //    bakåt ⇒ setlänken lämnar en engångsmarkering som läses (och raderas) före första målningen.
  useIsoLayoutEffect(() => {
    try {
      if (sessionStorage.getItem(RETURN_TAB_KEY) === "set") setTab("set");
      sessionStorage.removeItem(RETURN_TAB_KEY);
    } catch {
      /* privat läge */
    }
  }, []);
  const [range, setRange] = useState<string>(isPro ? "max" : "6m");
  const [pct, setPct] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<V2Sort>("recent");
  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [cardLots, setCardLots] = useState<CollectionRow[] | null>(null);
  const [sellItems, setSellItems] = useState<SellItem[]>([]);
  const [sellOpen, setSellOpen] = useState(false);
  const [measure, setMeasure] = useState<SetMeasure>("cards");
  const [setsSort, setSetsSort] = useState<SetSort>("closest");
  const [manage, setManage] = useState<{ id: string; name: string; isPublic: boolean; del: boolean } | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const wide = useIsWide();

  const openSheet = (k: SheetKind) => {
    setSheet(k);
    setSheetOpen(true);
  };
  const closeSheet = () => setSheetOpen(false);
  // DELNINGSARKET: innehållet ligger kvar medan arket glider ned (annars föll arket ihop i stället
  // för att glida, ägaren 2026-12-01) och tas bort först när det är nere.
  const [shareLive, setShareLive] = useState(false);
  const shareOpen = sheetOpen && sheet === "share";
  useEffect(() => {
    if (shareOpen) {
      setShareLive(true);
      return;
    }
    const id = window.setTimeout(() => setShareLive(false), 450);
    return () => window.clearTimeout(id);
  }, [shareOpen]);

  /* ---------- korten ---------- */
  const allGroups = useMemo(() => groupCollectionLots(rows), [rows]);
  const groups = useMemo(() => {
    const filtered = filterCollectionRows(rows, query);
    const base = filtered === rows ? allGroups : groupCollectionLots(filtered);
    if (sort !== "favorites") return sortCollectionGroups(base, sort);
    // Favoriter först, annars serverns ordning (senast tillagd). Stabil.
    return base
      .map((g, i) => ({ g, i, fav: g.lots.some((l) => l.favorite) }))
      .sort((a, b) => Number(b.fav) - Number(a.fav) || a.i - b.i)
      .map((x) => x.g);
  }, [rows, allGroups, query, sort]);
  const filterActive = query.trim().length > 0;
  const pickedGroups = useMemo(() => groups.filter((g) => picked.has(g.key)), [groups, picked]);
  const pickedLots = useMemo(() => pickedGroups.flatMap((g) => g.lots), [pickedGroups]);

  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setPicked(new Set());
  }, []);
  // Esc lämnar väljläget (ägaren 2026-12-01: på bred skärm gick det inte att komma ur). Ligger ett ark
  // eller en panel öppen stänger Esc den först — panelen fångar tangenten före den här lyssnaren.
  const overlayOpen = sheetOpen || cardLots != null || sellOpen;
  // Menyraden göms medan väljläget är på — åtgärdsraden tar dess plats längst ned (ägaren 2026-12-05).
  useEffect(() => {
    if (!selectMode) return;
    const root = document.documentElement;
    root.setAttribute("data-hide-bottom-tabs", "");
    return () => root.removeAttribute("data-hide-bottom-tabs");
  }, [selectMode]);
  useEffect(() => {
    if (!selectMode || overlayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") exitSelect();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectMode, overlayOpen, exitSelect]);

  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const startPress = (key: string) => {
    longPressed.current = false;
    if (selectMode) return;
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      hapticTick();
      setSelectMode(true);
      setPicked(new Set([key]));
    }, LONG_PRESS_MS);
  };
  const cancelPress = () => {
    if (pressTimer.current != null) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };
  const tapTile = (key: string, lots: CollectionRow[]) => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    if (selectMode) {
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }
    setCardLots([...lots]);
  };

  const viewProduct = (lot: CollectionRow) => {
    if (lot.slug) {
      if (!openProductOverlay(lot.slug)) router.push(`/produkter/${lot.slug}`);
    } else toast({ title: tc("gridNoProductTitle"), description: tc("gridNoProductDesc"), variant: "error" });
  };
  const startSell = (items: SellItem[]) => {
    const free = items.filter((it) => !it.copies?.length || it.copies.some((c) => !c.listed));
    if (free.length === 0) {
      toast({ title: ts("sfAllListed") });
      return;
    }
    setSellItems(free);
    setSellOpen(true);
  };
  const sellLot = (lot: CollectionRow) => {
    const g = allGroups.find((x) => x.lots.some((l) => l.id === lot.id));
    const stack = lotsOldestFirst(g?.lots ?? [lot]);
    startSell([toSellItem(stack[0], stack)]);
  };

  /* ---------- värdet ---------- */
  const r = RANGES.find((x) => x.key === range) ?? RANGES[RANGES.length - 1];
  const chart = props.chart;
  const filtered = r.days == null || chart.length === 0 ? chart : chart.filter((p) => p.date >= cutoff(chart[chart.length - 1].date, r.days));
  const first = filtered[0]?.price;
  const last = filtered[filtered.length - 1]?.price;
  const delta = first != null && last != null ? last - first : null;
  const deltaPct = first != null && first > 0 && delta != null ? (delta / first) * 100 : null;
  const changeText = delta == null ? "–" : pct && deltaPct != null ? formatPercent(Math.round(deltaPct * 100) / 100) : signKr(delta);
  const changeColor = delta == null || delta === 0 ? GREY : delta > 0 ? TQ : "#e4e4e7";
  const periodText = tc(r.period);
  const pickRange = (key: string) => {
    if (key === "max" && !isPro) {
      openPaywallOrNavigate(router, { source: "collection-max" });
      return;
    }
    setRange(key);
  };

  /* ---------- pärmar ---------- */
  const goBinder = (id: string | null) => {
    closeSheet();
    exitSelect();
    if (id) setLastPortfolioId(id);
    router.push(id ? `/samling?parm=${id}` : "/samling");
  };
  const startNewBinder = () => {
    if (!props.canCreatePortfolio) {
      closeSheet();
      openPaywallOrNavigate(router, { source: "portfolio-limit" });
      return;
    }
    setNewName("");
    openSheet("new");
  };
  async function createBinder() {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const created = await apiFetch<PortfolioSummary>("/api/portfolios", { method: "POST", body: { name } });
      invalidatePortfolios();
      toast({ title: tp("createdToast", { name: created.name }), variant: "success" });
      goBinder(created.id);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === "PORTFOLIO_LIMIT") {
        closeSheet();
        openPaywallOrNavigate(router, { source: "portfolio-limit" });
      } else toast({ title: tp("createFailed"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }
  async function saveManage() {
    if (!manage || busy) return;
    const p = portfolios.find((x) => x.id === manage.id);
    if (!p) return;
    setBusy(true);
    try {
      if (manage.del) {
        await apiFetch(`/api/portfolios/${p.id}`, { method: "DELETE" });
        invalidatePortfolios();
        toast({ title: tp("deletedToast", { name: p.name }), variant: "success" });
        closeSheet();
        router.push("/samling");
        router.refresh();
        return;
      }
      const name = manage.name.trim() || p.name;
      if (name !== p.name || manage.isPublic !== p.isPublic) {
        await apiFetch(`/api/portfolios/${p.id}`, { method: "PATCH", body: { name, isPublic: manage.isPublic } });
        invalidatePortfolios();
        toast({ title: manage.isPublic !== p.isPublic ? (manage.isPublic ? tp("nowPublicToast", { name }) : tp("nowPrivateToast", { name })) : tp("savedToast"), variant: "success" });
        router.refresh();
      }
      closeSheet();
    } catch {
      toast({ title: manage.del ? tp("deleteFailed") : tp("saveFailed"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  /* ---------- flytta ---------- */
  const moveTargets = useMemo(() => {
    const from = new Set(pickedLots.map((l) => l.portfolioId ?? defaultPortfolioId));
    return from.size === 1 ? portfolios.filter((p) => !from.has(p.id)) : portfolios;
  }, [portfolios, pickedLots, defaultPortfolioId]);
  async function moveTo(target: PortfolioSummary) {
    if (busy || pickedLots.length === 0) return;
    setBusy(true);
    const portfolioId = target.id === defaultPortfolioId ? null : target.id;
    let ok = 0;
    for (const lot of pickedLots) {
      if ((lot.portfolioId ?? null) === portfolioId) {
        ok++;
        continue;
      }
      try {
        await apiFetch(`/api/collection/${lot.id}`, { method: "PATCH", body: { portfolioId } });
        ok++;
      } catch {
        /* räknas i kvittensen */
      }
    }
    const total = pickedLots.length;
    setBusy(false);
    closeSheet();
    exitSelect();
    toast({ title: ok === total ? tp("movedToast", { count: ok, name: target.name }) : tp("movedPartialToast", { ok, total, name: target.name }), variant: ok === total ? "success" : "error" });
    router.refresh();
  }

  /* ---------- set · sålt ---------- */
  const hasMaster = props.setRows.some((s) => s.printings != null && s.total != null && s.printings > s.total);
  const setList = useMemo(() => sortSetRows(props.setRows, setsSort, measure), [props.setRows, setsSort, measure]);
  const setsDone = props.setRows.filter((s) => s.percent != null && s.percent >= 100).length;
  const sold = useMemo(() => soldSummary(props.sales), [props.sales]);

  const sortLabel = (s: V2Sort) => (s === "favorites" ? t("sortFav") : tc(`sort${s.charAt(0).toUpperCase()}${s.slice(1)}` as "sortRecent"));
  const binderLabel = selected ? selected.name : many ? t("allBinders") : (portfolios[0]?.name ?? tc("h1"));
  const empty = rows.length === 0;
  const showShare = props.totalValue > 0 && !selectMode;
  const shareTitle = selected?.name ?? tshare("collectionName");
  const shareChart = shareChartWindow(props.chart, 90);
  const countText = tab === "samling" ? t("objects", { count: props.itemCount }) : tab === "set" ? t("setsCount", { count: props.setRows.length }) : t("soldCount", { count: props.sales.length });

  // ⛔ pointer-events ÄRVS: arkens bakgrund (tryck utanför = stäng) måste få ta emot tryck när ett ark
  // är öppet, och lagret får inte ligga i vägen för sidan när inget är det.
  const sheets = (
    <SamlingSheetLayer active={sheetOpen || !!cardLots}>
      {/* val: sortering */}
      <V2Sheet open={sheetOpen && (sheet === "sort" || sheet === "setsort")} title={sheet === "setsort" ? tset("sortLabel") : tc("sortLabel")} closeLabel={tp("close")} onClose={closeSheet}>
        <div className="flex flex-col">
          {sheet === "setsort"
            ? SET_SORTS.map((s) => (
                <button key={s} type="button" onClick={() => (setSetsSort(s), closeSheet())} className="flex h-[60px] items-center justify-between border-b border-[#232327] text-left text-base font-semibold">
                  <span>{tset(`sort_${s}`)}</span>
                  <CheckMark on={setsSort === s} />
                </button>
              ))
            : SORTS.map((s) => (
                <button key={s} type="button" onClick={() => (setSort(s), closeSheet())} className="flex h-[60px] items-center justify-between border-b border-[#232327] text-left text-base font-semibold">
                  <span>{sortLabel(s)}</span>
                  <CheckMark on={sort === s} />
                </button>
              ))}
        </div>
      </V2Sheet>

      {/* vinstens uppdelning */}
      <V2Sheet open={sheetOpen && sheet === "profit"} title={tc("statProfit")} closeLabel={tp("close")} onClose={closeSheet}>
        <div className="flex flex-col">
          {[
            { k: t("worthNow"), v: formatPrice(props.profit.cost + props.profit.amount), c: "#fafafa" },
            { k: t("paid"), v: formatPrice(props.profit.cost), c: "#fafafa" },
            { k: t("profit"), v: signKr(props.profit.amount), c: props.profit.amount >= 0 ? TQ : "#fafafa" },
          ].map((row) => (
            <div key={row.k} className="flex h-[58px] items-center justify-between border-b border-[#232327]">
              <span className="text-base text-[#d4d4d8]">{row.k}</span>
              <span className="text-lg font-bold tabular-nums" style={{ color: row.c }}>
                {row.v}
              </span>
            </div>
          ))}
        </div>
        {props.profit.excluded > 0 && <div className="mt-3 text-[13px] leading-snug text-[#a1a1aa]">{t("profitMissing", { count: props.profit.excluded })}</div>}
      </V2Sheet>

      {/* pärmar */}
      <V2Sheet open={sheetOpen && sheet === "binder"} title={t("binders")} closeLabel={tp("close")} onClose={closeSheet}>
        <div className="flex flex-col">
          {many && (
            <button type="button" onClick={() => goBinder(null)} className="flex h-[68px] items-center gap-3 border-b border-[#232327] text-left">
              <CheckMark on={!selected} />
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-base font-semibold">{t("allBinders")}</span>
                <span className="text-[13px] text-[#a1a1aa]">{tp("itemCount", { count: portfolios.reduce((a, p) => a + p.itemCount, 0) })}</span>
              </span>
            </button>
          )}
          {portfolios.map((p) => (
            <div key={p.id} className="flex h-[68px] items-center gap-1.5 border-b border-[#232327]">
              <button type="button" onClick={() => goBinder(many ? p.id : null)} className="flex h-[68px] min-w-0 flex-1 items-center gap-3 text-left">
                <CheckMark on={many ? selected?.id === p.id : true} />
                <span className="flex min-w-0 flex-col gap-[3px]">
                  <span className="truncate text-base font-semibold">{p.name}</span>
                  <span className="text-[13px] text-[#a1a1aa]">
                    {tp("itemCount", { count: p.itemCount })} · {p.isPublic ? t("onProfile") : t("private")}
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label={tp("manageAria", { name: p.name })}
                onClick={() => {
                  setManage({ id: p.id, name: p.name, isPublic: p.isPublic, del: false });
                  openSheet("manage");
                }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#d4d4d8]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "currentColor" }}>
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
            </div>
          ))}
          <button type="button" onClick={startNewBinder} className="flex h-16 items-center gap-3 text-left text-base font-semibold">
            <Plus />
            <span className="flex-1">{tp("newBinder")}</span>
            {!props.canCreatePortfolio && !isPro && (
              <span className="flex h-[22px] items-center rounded-full border px-2 text-[11px] font-bold tracking-wide" style={{ color: TQ, borderColor: "rgba(45,212,191,0.5)" }}>
                PRO
              </span>
            )}
          </button>
        </div>
      </V2Sheet>

      {/* hantera pärm */}
      <V2Sheet open={sheetOpen && sheet === "manage"} title={tp("manageTitle")} closeLabel={tp("cancel")} onClose={closeSheet} keyboardLift>
        {manage &&
          (() => {
            const p = portfolios.find((x) => x.id === manage.id);
            return (
              <div>
                <label className="mt-1 flex flex-col gap-1.5">
                  <span className="text-[13px] text-[#a1a1aa]">{tp("nameLabel")}</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={manage.name}
                    onChange={(e) => setManage({ ...manage, name: e.target.value })}
                    className="h-[52px] rounded-2xl border border-white/[0.12] bg-white/[0.06] px-4 text-[17px] font-semibold outline-none"
                  />
                </label>
                <button type="button" role="switch" aria-checked={manage.isPublic} onClick={() => setManage({ ...manage, isPublic: !manage.isPublic })} className="mt-2.5 flex min-h-16 w-full items-center justify-between gap-3.5 border-b border-[#232327] text-left">
                  <span className="text-base font-semibold">{tp("publicLabel")}</span>
                  <span aria-hidden="true" className="relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors duration-200" style={{ background: manage.isPublic ? TQ : "rgba(255,255,255,0.16)" }}>
                    <span className="absolute left-[3px] top-[3px] h-6 w-6 rounded-full bg-[#fafafa] transition-transform duration-200" style={{ transform: manage.isPublic ? "translateX(20px)" : "none" }} />
                  </span>
                </button>
                <div className="mt-2.5 text-[13px] leading-snug text-[#a1a1aa]">{tp("publicHint")}</div>
                {manage.isPublic && p && p.itemCount === 0 && <div className="mt-2 text-[13px] leading-snug text-[#a1a1aa]">{tp("publicEmptyHint")}</div>}
                {manage.del && p && <div className="mt-3.5 text-sm leading-snug text-[#e4e4e7]">{tp("deleteExplain", { count: p.itemCount })}</div>}
                {/* Posterna faller till standardpärmen — är den offentlig blir privata kort synliga. */}
                {manage.del && p && !p.isPublic && p.itemCount > 0 && portfolios.some((x) => x.isDefault && x.isPublic) && (
                  <div className="mt-2 text-sm leading-snug text-[#e4e4e7]">{tp("deletePublicHint")}</div>
                )}
                <button type="button" disabled={busy} onClick={() => void saveManage()} className={`mt-[18px] h-[52px] w-full text-base ${WHITE_BTN}`} style={{ opacity: busy ? 0.6 : 1 }}>
                  {manage.del && p ? tp("deleteConfirm", { count: p.itemCount }) : tp("save")}
                </button>
                {p && !p.isDefault && (
                  <button type="button" onClick={() => setManage({ ...manage, del: !manage.del })} className="mt-1 h-[46px] w-full text-[15px] font-medium text-[#d4d4d8]">
                    {manage.del ? t("undo") : t("deleteBinder")}
                  </button>
                )}
              </div>
            );
          })()}
      </V2Sheet>

      {/* ny pärm */}
      <V2Sheet open={sheetOpen && sheet === "new"} title={tp("newBinder")} closeLabel={tp("cancel")} onClose={closeSheet} keyboardLift>
        <label className="mt-1 flex flex-col gap-1.5">
          <span className="text-[13px] text-[#a1a1aa]">{tp("nameLabel")}</span>
          <input
            type="text"
            maxLength={40}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={tp("namePlaceholder")}
            className="h-[52px] rounded-2xl border border-white/[0.12] bg-white/[0.06] px-4 text-[17px] font-semibold outline-none placeholder:font-normal placeholder:text-[#71717a]"
          />
        </label>
        <div className="mt-2.5 text-[13px] leading-snug text-[#a1a1aa]">{tp("newBinderHint")}</div>
        <button type="button" disabled={busy || !newName.trim()} onClick={() => void createBinder()} className={`mt-[18px] h-[52px] w-full text-base ${WHITE_BTN}`} style={{ opacity: busy || !newName.trim() ? 0.4 : 1 }}>
          {tp("create")}
        </button>
      </V2Sheet>

      {/* flytta */}
      <V2Sheet open={sheetOpen && sheet === "move"} title={tp("moveTitle", { count: pickedLots.length })} closeLabel={tp("cancel")} onClose={closeSheet}>
        <div className="flex flex-col">
          {moveTargets.map((p) => (
            <button key={p.id} type="button" disabled={busy} onClick={() => void moveTo(p)} className="flex h-16 items-center justify-between border-b border-[#232327] text-left">
              <span className="text-base font-semibold">{p.name}</span>
              <span className="text-[13px] text-[#a1a1aa]">{tp("itemCount", { count: p.itemCount })}</span>
            </button>
          ))}
        </div>
      </V2Sheet>

      {/* dela */}
      <V2Sheet open={sheetOpen && sheet === "share"} title={tshare("collectionTitle")} closeLabel={tshare("back")} onClose={closeSheet}>
        {shareLive && (
          <ShareCardPanel
            source="collection"
            look="v2"
            previewMax="min(52dvh, 460px)"
            name={shareTitle}
            render={(domain) =>
              renderCollectionShareCard({
                title: shareTitle,
                subtitle: tshare("collectionItems", { count: props.itemCount }),
                value: { label: tshare("collectionValueLabel"), text: formatPrice(props.totalValue) },
                change: shareChangeOverDays(props.chart, 30, tshare("period30")),
                chart: shareChart.points,
                chartPeriod: tshare("chartDays", { days: shareChart.days }),
                top: props.shareTop,
                footer: { lead: tshare("collectionFooterLead"), domain },
              })
            }
          />
        )}
      </V2Sheet>

      <SamlingCardSheet
        lots={cardLots}
        portfolios={portfolios}
        isPro={isPro}
        onViewProduct={viewProduct}
        onSell={sellLot}
        onClosed={(res) => {
          setCardLots(null);
          exitSelect();
          if (res.removed > 0 || res.failed > 0) {
            toast({
              title: res.failed > 0 ? tc("gridPartialTitle") : t("removedToast", { count: res.removed }),
              variant: res.failed > 0 ? "error" : "success",
            });
          } else if (res.changed && !res.favOnly) toast({ title: tc("updatedToast"), variant: "success" });
          // Gratiskontot graderade ett kort ⇒ visa vad Pro gör av det (ägarbeslut 2026-10-15).
          if (res.graded && !isPro) window.setTimeout(() => openPaywallOrNavigate(router, slabPaywallOptions(res.graded!)), 350);
          if (res.changed) router.refresh();
        }}
      />
    </SamlingSheetLayer>
  );

  return (
    <div className="-mt-3 px-1.5 pb-6 lg:mt-0 lg:flex lg:gap-11 lg:px-0" data-samling-v2>
      {/* BRED SKÄRM: pärmarna ligger framme i en vänsterspalt (telefonen har dem bakom knappen överst). */}
      <aside className="sticky top-24 hidden w-[232px] flex-none self-start lg:block" data-samling-aside>
        <div className="px-3 text-[13px] text-[#a1a1aa]">{t("binders")}</div>
        <div className="mt-2 flex flex-col gap-0.5">
          {many && (
            <button type="button" onClick={() => goBinder(null)} className="flex h-[52px] flex-col justify-center gap-0.5 rounded-[14px] px-3 text-left hover:bg-white/[0.04]" style={{ background: !selected ? "rgba(255,255,255,0.07)" : undefined }}>
              <span className="truncate text-[15px] font-semibold" style={{ color: !selected ? "#fafafa" : "#d4d4d8" }}>
                {t("allBinders")}
              </span>
              <span className="text-xs text-[#a1a1aa]">{tp("itemCount", { count: portfolios.reduce((a, p) => a + p.itemCount, 0) })}</span>
            </button>
          )}
          {portfolios.map((p) => {
            const on = many ? selected?.id === p.id : true;
            return (
              <div key={p.id} className="flex h-[52px] items-center rounded-[14px] pl-3 pr-1 hover:bg-white/[0.04]" style={{ background: on ? "rgba(255,255,255,0.07)" : undefined }}>
                <button type="button" onClick={() => goBinder(many ? p.id : null)} className="flex h-[52px] min-w-0 flex-1 flex-col justify-center gap-0.5 text-left">
                  <span className="truncate text-[15px] font-semibold" style={{ color: on ? "#fafafa" : "#d4d4d8" }}>
                    {p.name}
                  </span>
                  <span className="truncate text-xs text-[#a1a1aa]">
                    {tp("itemCount", { count: p.itemCount })} · {p.isPublic ? t("onProfile") : t("private")}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={tp("manageAria", { name: p.name })}
                  onClick={() => {
                    setManage({ id: p.id, name: p.name, isPublic: p.isPublic, del: false });
                    openSheet("manage");
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#a1a1aa] hover:bg-white/[0.06]"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "currentColor" }}>
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
              </div>
            );
          })}
          <button type="button" onClick={startNewBinder} className="flex h-12 items-center gap-2.5 rounded-[14px] px-3 text-left text-[15px] font-semibold text-[#d4d4d8] hover:bg-white/[0.04]">
            <Plus size={18} />
            <span className="flex-1">{tp("newBinder")}</span>
            {!props.canCreatePortfolio && !isPro && (
              <span className="flex h-[22px] items-center rounded-full border px-2 text-[11px] font-bold tracking-wide" style={{ color: TQ, borderColor: "rgba(45,212,191,0.5)" }}>
                PRO
              </span>
            )}
          </button>
        </div>
        {showShare && (
          <button type="button" onClick={() => openSheet("share")} className={`mt-[18px] flex h-[46px] w-full items-center justify-center gap-2 rounded-full text-sm font-semibold ${GLASS}`}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }}>
              <path d="M12 15V4m0 0L8 8m4-4 4 4" />
              <path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
            </svg>
            <span>{t("shareCollection")}</span>
          </button>
        )}
        {/* Filen med hela samlingen — fanns bara på bred skärm i gamla vyn och ska finnas kvar. */}
        {rows.length > 0 && (
          <a href="/api/collection/export" className="mt-3 flex h-10 items-center justify-center text-[13px] font-medium text-[#a1a1aa] hover:text-[#fafafa]">
            {tc("exportCsv")}
          </a>
        )}
        {props.importEnabled && (
          <Link href="/samling/importera" className="flex h-10 items-center justify-center text-[13px] font-medium text-[#a1a1aa] hover:text-[#fafafa]">
            {tc("importCsv")}
          </Link>
        )}
      </aside>

      <div className="min-w-0 lg:flex-1">
      {/* överst: pärmen som en knapp + dela */}
      <div className="flex h-11 items-center justify-between lg:hidden">
        <button type="button" data-samling-binder-pill onClick={() => openSheet("binder")} className={`flex h-11 max-w-[250px] items-center gap-1.5 rounded-full pl-4 pr-3.5 text-[15px] font-semibold ${GLASS}`}>
          <span className="truncate">{binderLabel}</span>
          <Chevron />
        </button>
        {showShare && (
          <button type="button" onClick={() => openSheet("share")} aria-label={tshare("collectionOpen")} className={`flex h-11 w-11 items-center justify-center rounded-full ${GLASS}`}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }}>
              <path d="M12 15V4m0 0L8 8m4-4 4 4" />
              <path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
            </svg>
          </button>
        )}
      </div>

      {/* flikar */}
      <div className="mt-2.5 flex items-center justify-between border-b border-[#1f1f23] lg:mt-0">
        <div className="flex gap-3.5 lg:gap-[22px]" role="tablist">
          <Word on={tab === "samling"} onClick={() => setTab("samling")}>
            {tc("tabCollection")}
          </Word>
          <Word on={tab === "set"} onClick={() => setTab("set")}>
            {tc("tabSets")}
          </Word>
          <Word on={tab === "salt"} onClick={() => setTab("salt")}>
            {props.sales.length > 0 ? `${tc("tabSold")} (${props.sales.length})` : tc("tabSold")}
          </Word>
        </div>
        <div className="text-[13px] tabular-nums text-[#a1a1aa]">{countText}</div>
      </div>

      {tab === "samling" && (
        <>
          {rows.length > 0 && (
            <>
              {/* värdet (bred skärm: värdet till vänster, kurvan till höger) */}
              <div className="lg:mt-7 lg:flex lg:items-end lg:gap-10">
              <div className="mt-6 flex flex-col items-center gap-2 lg:mt-0 lg:w-80 lg:flex-none lg:items-start">
                <div className="text-[13px] text-[#a1a1aa]">{tc("totalValueLabel")}</div>
                {/* Värdekällan: Cardmarket eller Tradera (Pro). */}
                <div role="group" aria-label={t("valueSourceAria")} className="-mt-2 flex items-center gap-4" data-value-source>
                  <Word on={valueSource === "cardmarket"} onClick={() => pickValueSource("cardmarket")} size={13}>
                    Cardmarket
                  </Word>
                  <Word on={valueSource === "tradera"} onClick={() => pickValueSource("tradera")} size={13}>
                    {isPro ? (
                      "Tradera"
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Lock /> Tradera
                      </span>
                    )}
                  </Word>
                </div>
                <div className="text-5xl font-bold leading-none tracking-[-0.035em] tabular-nums transition-opacity lg:text-[58px]" style={{ opacity: sourcePending ? 0.45 : 1 }}>{formatPrice(props.totalValue)}</div>
                {/* Telefonen: de två talen under värdet. Bred skärm: de står på verktygsraden (se nedan). */}
                {props.profit.has ? (
                  <div className="mt-1 flex items-center lg:hidden">
                    <button type="button" onClick={() => setPct((v) => !v)} aria-label={pct ? tc("showInKr") : tc("showInPct")} className="flex h-12 flex-col items-center justify-center gap-[3px] px-[22px]">
                      <span className="text-xs text-[#a1a1aa]">{periodText.charAt(0).toUpperCase() + periodText.slice(1)}</span>
                      <span className="text-base font-semibold tabular-nums" style={{ color: changeColor }}>
                        {changeText}
                      </span>
                    </button>
                    <span aria-hidden="true" className="h-[30px] w-px bg-[#2a2a2f]" />
                    <button type="button" onClick={() => openSheet("profit")} className="flex h-12 flex-col items-center justify-center gap-[3px] px-[22px]">
                      <span className="text-xs text-[#a1a1aa]">{t("profit")}</span>
                      <span className="text-base font-semibold tabular-nums" style={{ color: props.profit.amount >= 0 ? TQ : "#e4e4e7" }}>
                        {signKr(props.profit.amount)}
                      </span>
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setPct((v) => !v)} aria-label={pct ? tc("showInKr") : tc("showInPct")} className="h-7 text-sm font-medium tabular-nums lg:hidden" style={{ color: changeColor }}>
                    {changeText} <span className="text-[#a1a1aa]">{periodText}</span>
                  </button>
                )}
              </div>
              <div className="lg:min-w-0 lg:flex-1">
              <div className="-mx-4 mt-3.5 lg:mx-0 lg:mt-0">
                <PriceChartLazy data={filtered} minimal height={wide ? 150 : 132} emptyDescription={valueSource === "tradera" ? t("traderaChartEmpty") : tc("valueChartEmpty")} />
              </div>
              <div className="mt-0.5 flex justify-between px-[18px] lg:justify-end lg:gap-1.5 lg:px-0">
                {RANGES.map((opt) => (
                  <Word key={opt.key} on={range === opt.key} onClick={() => pickRange(opt.key)} size={13} className="min-w-11 justify-center px-1.5">
                    {opt.key === "max" && !isPro ? (
                      <span className="inline-flex items-center gap-1">
                        <Lock /> {tc(opt.label)}
                      </span>
                    ) : (
                      tc(opt.label)
                    )}
                  </Word>
                ))}
              </div>
              </div>
              </div>

              {/* top movers (telefonen: egen rad; bred skärm: på verktygsraden) */}
              {props.movers.length > 0 && !selectMode && !filterActive && (
                <>
                  <div className="mt-[26px] flex items-baseline justify-between lg:hidden">
                    <span className="text-[17px] font-bold tracking-tight">{tc("topMovers")}</span>
                    <span className="text-[13px] text-[#a1a1aa]">{t("moverPeriod")}</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5 lg:hidden">
                    {props.movers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => m.slug && (openProductOverlay(m.slug) || router.push(`/produkter/${m.slug}`))}
                        className="flex h-[72px] items-center gap-2.5 rounded-2xl bg-white/[0.05] pl-2 pr-3 text-left"
                      >
                        {m.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={m.imageUrl} alt="" loading="lazy" className="h-14 w-10 shrink-0 rounded object-contain" />
                        ) : (
                          <span className="h-14 w-10 shrink-0 rounded bg-white/[0.06]" />
                        )}
                        {/* Tre egna rader — inget tal delar rad med ett annat, så inget kan kapas. */}
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[13px] leading-[17px] text-[#a1a1aa]">{m.name}</span>
                          <span className="whitespace-nowrap text-[16px] font-semibold leading-[21px] tabular-nums" style={{ color: TQ }}>
                            {signKr(m.gain)}
                          </span>
                          <span className="whitespace-nowrap text-xs leading-4 tabular-nums text-[#a1a1aa]">{pctText(m.percent)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {/* sök · sortera · välj */}
              {!selectMode && (
                <div className="mt-6 flex items-center gap-2.5 lg:mt-8 lg:gap-3">
                  <div className="relative min-w-0 flex-1 lg:w-[340px] lg:flex-none">
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="absolute left-4 top-[15px]" style={{ fill: "none", stroke: GREY, strokeWidth: 2, strokeLinecap: "round" }}>
                      <path d="M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM20 20l-3.5-3.5" />
                    </svg>
                    <input
                      type="text"
                      enterKeyHint="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t("search")}
                      aria-label={t("search")}
                      className="h-12 w-full rounded-full border border-white/10 bg-white/[0.06] pl-11 pr-[86px] text-base outline-none placeholder:text-[#8b8b93] lg:pr-11"
                    />
                    {query && (
                      <button type="button" onClick={() => setQuery("")} aria-label={tc("filterClear")} className="absolute right-[46px] top-1.5 flex h-9 w-9 items-center justify-center text-[#a1a1aa] lg:right-1.5">
                        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round" }}>
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </button>
                    )}
                    <button type="button" onClick={() => openSheet("sort")} aria-label={tc("sortLabel")} className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-full text-[#e4e4e7] lg:hidden">
                      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
                        <path d="M4 7h16M7 12h10M10 17h4" />
                      </svg>
                    </button>
                  </div>
                  {/* bred skärm: sorteringen som en egen knapp med sitt val utskrivet */}
                  <button type="button" onClick={() => openSheet("sort")} className="hidden h-12 flex-none items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] pl-[18px] pr-3.5 text-sm font-semibold lg:flex">
                    <span>{sortLabel(sort)}</span>
                    <Chevron size={16} />
                  </button>
                  <button type="button" onClick={() => setSelectMode(true)} className="h-12 shrink-0 px-1 text-[15px] font-semibold text-[#e4e4e7] lg:px-2">
                    {tc("gridSelect")}
                  </button>
                  {/* BRED SKÄRM: periodens förändring och vinsten står här, till höger på verktygsraden
                      (ägaren 2026-12-01: inga top movers på bred skärm — de två talen i stället). */}
                  <div className="ml-auto hidden items-center lg:flex" data-samling-desk-stats>
                    <button type="button" onClick={() => setPct((v) => !v)} aria-label={pct ? tc("showInKr") : tc("showInPct")} className="flex h-12 flex-col items-end justify-center gap-[3px] px-5">
                      <span className="text-xs text-[#a1a1aa]">{periodText.charAt(0).toUpperCase() + periodText.slice(1)}</span>
                      <span className="text-base font-semibold tabular-nums" style={{ color: changeColor }}>
                        {changeText}
                      </span>
                    </button>
                    {props.profit.has && (
                      <>
                        <span aria-hidden="true" className="h-[30px] w-px bg-[#2a2a2f]" />
                        <button type="button" onClick={() => openSheet("profit")} className="flex h-12 flex-col items-end justify-center gap-[3px] pl-5">
                          <span className="text-xs text-[#a1a1aa]">{t("profit")}</span>
                          <span className="text-base font-semibold tabular-nums" style={{ color: props.profit.amount >= 0 ? TQ : "#e4e4e7" }}>
                            {signKr(props.profit.amount)}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
              {/* BRED SKÄRM, välj flera: verktygsraden byts mot ett kryss och antalet — krysset eller Esc lämnar läget. */}
              {selectMode && (
                <div className="mt-8 hidden h-12 items-center gap-3 lg:flex">
                  <button type="button" onClick={exitSelect} aria-label={tc("gridSelectCancel")} className={`flex h-11 w-11 items-center justify-center rounded-full ${GLASS}`}>
                    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
                      <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                  </button>
                  <span className="text-[17px] font-semibold tabular-nums">{t("selected", { count: pickedGroups.length })}</span>
                </div>
              )}
              {filterActive && groups.length > 0 && <div className="mt-2.5 text-[13px] text-[#a1a1aa]">{tc("filterMatchCount", { count: groups.length, total: allGroups.length })}</div>}
              {filterActive && groups.length === 0 && (
                <div className="flex flex-col items-center gap-3.5 pb-2.5 pt-11">
                  <div className="text-center text-base font-semibold">{tc("filterNoMatchTitle", { query: query.trim() })}</div>
                  <button type="button" onClick={() => setQuery("")} className={`h-11 px-5 text-[15px] ${GLASS_BTN}`}>
                    {tc("filterClear")}
                  </button>
                </div>
              )}

              {/* korten: tre i bredd */}
              <div className="mt-[18px] grid grid-cols-3 gap-x-2.5 gap-y-[18px] lg:mt-[22px] lg:grid-cols-6 lg:gap-x-[18px] lg:gap-y-[26px]" style={{ paddingTop: selectMode ? 4 : 0 }}>
                {groups.map((g) => {
                  const lot = g.lots[0];
                  const slab = lot.sealed ? null : collectionGrading(lot.gradingCompany, lot.grade);
                  const on = picked.has(g.key);
                  const unit = groupUnitValue(g.lots);
                  const profit = groupProfit(g.lots);
                  const fav = g.lots.some((l) => l.favorite);
                  const listed = g.lots.some((l) => l.traderaListed);
                  return (
                    <div key={g.key} className="relative transition-opacity duration-200" style={{ opacity: selectMode && !on ? 0.55 : 1 }} data-samling-tile>
                      <button
                        type="button"
                        onClick={() => tapTile(g.key, g.lots)}
                        onTouchStart={() => startPress(g.key)}
                        onTouchEnd={cancelPress}
                        onTouchMove={cancelPress}
                        onTouchCancel={cancelPress}
                        onContextMenu={(e) => e.preventDefault()}
                        aria-label={lot.name}
                        aria-pressed={selectMode ? on : undefined}
                        className="flex w-full select-none flex-col gap-1.5 text-left [-webkit-touch-callout:none]"
                      >
                        <span className="relative block w-full rounded-[7px]" style={{ aspectRatio: "63 / 88", boxShadow: `0 0 0 2px ${on ? TQ : "transparent"}` }}>
                          {slab && isPro ? (
                            <span className="absolute inset-0 flex items-center justify-center">
                              <GradedSlab imageUrl={lot.imageUrl} issuer={slab.issuer} gradeTenths={slab.gradeTenths} alt={lot.name} className="h-full" />
                            </span>
                          ) : lot.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={lot.imageUrl} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full rounded-md bg-[#121214]" style={{ objectFit: lot.sealed ? "contain" : "cover" }} />
                          ) : (
                            <span className="absolute inset-0 rounded-md bg-[#121214]" />
                          )}
                          {listed && (
                            <span className="absolute bottom-[5px] left-[5px] flex h-5 items-center rounded-full border border-white/[0.18] bg-[rgba(10,10,11,0.74)] px-[7px] text-[10px] font-semibold backdrop-blur-sm">{t("forSale")}</span>
                          )}
                          {g.quantity > 1 && (
                            <span className="absolute bottom-[5px] right-[5px] flex h-5 items-center rounded-full border border-white/[0.18] bg-[rgba(10,10,11,0.74)] px-[7px] text-[11px] font-bold tabular-nums backdrop-blur-sm">×{g.quantity}</span>
                          )}
                          {fav && !selectMode && (
                            <span aria-hidden="true" className="absolute right-[5px] top-[5px] flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[rgba(10,10,11,0.74)]">
                              <svg width="12" height="12" viewBox="0 0 24 24" style={{ fill: TQ }}>
                                <path d={STAR_PATH} />
                              </svg>
                            </span>
                          )}
                          {selectMode && (
                            <span aria-hidden="true" className="absolute right-[5px] top-[5px] flex h-6 w-6 items-center justify-center rounded-full" style={{ background: on ? TQ : "rgba(10,10,11,0.55)", border: `1.5px solid ${on ? TQ : "rgba(255,255,255,0.5)"}` }}>
                              <CheckMark on={on} color="#04110f" size={14} />
                            </span>
                          )}
                        </span>
                        <span className="w-full truncate text-xs text-[#a1a1aa]">{lot.name}</span>
                        <span className="-mt-[3px] text-sm font-semibold tabular-nums">
                          {unit != null ? formatPrice(unit) : "–"}
                          {/* Tradera-läget: varan saknar Tradera-affärer ⇒ Cardmarket-värdet, märkt. */}
                          {valueSource === "tradera" && unit != null && lot.valueSource?.kind === "cardmarket" && (
                            <span className="ml-1 text-[10px] font-semibold text-[#a1a1aa]" title={t("cmFallbackLine")}>
                              CM
                            </span>
                          )}
                        </span>
                        {profit && (
                          <span className="-mt-1 whitespace-nowrap text-[11px] font-semibold tabular-nums" style={{ color: profit.amount >= 0 ? TQ : GREY }}>
                            {signKr(profit.amount)}
                            {profit.percent != null ? ` · ${profit.percent < 0 ? "−" : "+"}${Math.abs(Math.round(profit.percent))} %` : ""}
                          </span>
                        )}
                      </button>
                      {slab && !isPro && !selectMode && (
                        <button
                          type="button"
                          onClick={() => openPaywallOrNavigate(router, slabPaywallOptions(lot))}
                          aria-label={tc("gridGradedLocked", { grading: `${lot.gradingCompany} ${gradeNumber(slab.gradeTenths)}` })}
                          className="absolute left-[5px] top-[5px] flex h-[22px] items-center gap-1 rounded-full border border-white/[0.18] bg-[rgba(10,10,11,0.74)] px-[7px] text-[10px] font-bold"
                        >
                          <span>
                            {lot.gradingCompany} {gradeNumber(slab.gradeTenths)}
                          </span>
                          <Lock size={10} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* tom pärm · tom samling */}
          {rows.length === 0 && selected && (
            <div className="flex flex-col items-center pt-[90px] lg:mx-auto lg:max-w-md">
              <div aria-hidden="true" className="h-[123px] w-[88px] rounded-[7px] border-[1.5px] border-dashed border-white/25" />
              <div className="mt-[22px] text-[22px] font-bold tracking-tight">{t("binderEmptyTitle")}</div>
              <div className="mt-2 max-w-[290px] text-center text-[15px] leading-snug text-[#a1a1aa]">{t("binderEmptyBody")}</div>
            </div>
          )}
          {empty && !selected && (
            <div className="flex flex-col items-center pt-[70px] lg:mx-auto lg:max-w-md">
              <div aria-hidden="true" className="relative h-[150px] w-[190px]">
                <span className="absolute left-3 top-[18px] h-[117px] w-[84px] -rotate-[11deg] rounded-[7px] border-[1.5px] border-dashed border-white/20" />
                <span className="absolute right-3 top-[18px] h-[117px] w-[84px] rotate-[11deg] rounded-[7px] border-[1.5px] border-dashed border-white/20" />
                <span className="absolute left-[51px] top-1.5 flex h-[123px] w-[88px] items-center justify-center rounded-[7px] border-[1.5px] border-white/30 bg-[#0d0d0f] text-[#a1a1aa]">
                  <Plus size={26} />
                </span>
              </div>
              <div className="mt-[22px] text-2xl font-bold tracking-tight">{tc("emptyTitle")}</div>
              <div className="mt-2 max-w-[290px] text-center text-[15px] leading-snug text-[#a1a1aa]">{t("emptyBody")}</div>
              <Link href="/skanna" className={`mt-[26px] flex h-[52px] w-full items-center justify-center text-base ${WHITE_BTN}`}>
                {t("scan")}
              </Link>
              <Link href="/produkter" className={`mt-2.5 flex h-[52px] w-full items-center justify-center text-base ${GLASS_BTN}`}>
                {t("searchCard")}
              </Link>
            </div>
          )}
        </>
      )}

      <div className="lg:max-w-[680px]">
      {/* set */}
      {tab === "set" &&
        (props.setRows.length === 0 ? (
          <div className="flex flex-col items-center pt-[70px] text-center">
            <div className="text-[22px] font-bold tracking-tight">{tset("emptyTitle")}</div>
            <div className="mt-2 max-w-[290px] text-[15px] leading-snug text-[#a1a1aa]">{tset("emptyDesc")}</div>
            <Link href="/sets" className={`mt-6 flex h-[52px] w-full items-center justify-center text-base ${GLASS_BTN}`}>
              {tset("emptyAction")}
            </Link>
          </div>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-[18px]">
              {[
                { k: tset("statStarted"), v: props.setRows.length },
                { k: tset("statCompleted"), v: setsDone },
              ].map((s) => (
                <div key={s.k} className="flex flex-col gap-[3px]">
                  <span className="text-[13px] text-[#a1a1aa]">{s.k}</span>
                  <span className="text-[22px] font-bold tracking-tight tabular-nums">{s.v}</span>
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex items-center justify-between">
              <div className="flex gap-4" role="group" aria-label={tset("measureLabel")}>
                {hasMaster && (
                  <>
                    <Word on={measure === "cards"} onClick={() => setMeasure("cards")} size={14}>
                      {tset("measureCards")}
                    </Word>
                    <Word on={measure === "master"} onClick={() => setMeasure("master")} size={14}>
                      {tset("measureMaster")}
                    </Word>
                  </>
                )}
              </div>
              <button type="button" onClick={() => openSheet("setsort")} aria-label={tset("sortLabel")} className="flex h-11 items-center gap-1 text-sm font-semibold text-[#d4d4d8]">
                <span>{tset(`sort_${setsSort}`)}</span>
                <Chevron size={16} />
              </button>
            </div>
            <div className="flex flex-col border-t border-[#1f1f23]">
              {setList.map((s) => {
                const owned = measure === "master" ? s.ownedPrintings : s.ownedCards;
                const total = measure === "master" ? s.printings : s.total;
                const ratio = total ? Math.min(1, owned / total) : null;
                return (
                  <Link key={s.setId} href={`/samling/set/${s.setId}`} prefetch={false} onClick={markReturnToSets} className="flex h-[84px] items-center gap-3.5 border-b border-[#1f1f23] text-left">
                    {s.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.logoUrl} alt="" loading="lazy" className="h-[46px] w-[84px] shrink-0 object-contain" />
                    ) : (
                      <span className="h-[46px] w-[84px] shrink-0" />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-[9px]">
                      <span className="flex items-baseline justify-between gap-2.5">
                        <span className="truncate text-base font-semibold">{s.setName}</span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums" style={{ color: ratio === 1 ? TQ : "#fafafa" }}>
                          {total ? tset("countOf", { owned, total }) : "–"}
                        </span>
                      </span>
                      {ratio != null && (
                        <span aria-hidden="true" className="relative block h-1 overflow-hidden rounded-sm bg-[#26262b]">
                          <span className="absolute inset-y-0 left-0 rounded-sm" style={{ width: `${Math.max(2, Math.round(ratio * 100))}%`, background: TQ }} />
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </div>
            {many && <div className="mt-[18px] text-[13px] leading-snug text-[#a1a1aa]">{t("setsAllBinders")}</div>}
          </>
        ))}

      {/* sålt */}
      {tab === "salt" &&
        (props.sales.length === 0 ? (
          <div className="flex flex-col items-center pt-[70px] text-center">
            <div className="text-[22px] font-bold tracking-tight">{tc("soldEmptyTitle")}</div>
            <div className="mt-2 max-w-[290px] text-[15px] leading-snug text-[#a1a1aa]">{tc("soldEmptyDesc")}</div>
          </div>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-[18px]">
              {[
                { k: tc("soldTotal"), v: formatPrice(sold.totalSaleOre), c: "#fafafa" },
                { k: tc("soldResult"), v: sold.totalCostOre > 0 ? signKr(sold.resultOre) : "–", c: sold.totalCostOre > 0 && sold.resultOre >= 0 ? TQ : "#fafafa" },
                { k: tc("soldCount"), v: String(sold.count), c: "#fafafa" },
                { k: tc("soldBestDeal"), v: sold.bestResultOre != null ? signKr(sold.bestResultOre) : "–", c: "#fafafa" },
              ].map((s) => (
                <div key={s.k} className="flex flex-col gap-[3px]">
                  <span className="text-[13px] text-[#a1a1aa]">{s.k}</span>
                  <span className="text-[22px] font-bold tracking-tight tabular-nums" style={{ color: s.c }}>
                    {s.v}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-[18px] flex flex-col border-t border-[#1f1f23]">
              {props.sales.map((s) => {
                const res = s.purchasePriceOre != null ? s.salePriceOre - s.purchasePriceOre : null;
                return (
                  <div key={s.id} className="flex h-[86px] items-center gap-3 border-b border-[#1f1f23]">
                    {s.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.imageUrl} alt="" loading="lazy" className="h-16 w-[46px] shrink-0 rounded object-contain" />
                    ) : (
                      <span className="h-16 w-[46px] shrink-0 rounded bg-white/[0.06]" />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-base font-semibold">{s.name}</span>
                      <span className="truncate text-[13px] text-[#a1a1aa]">
                        {[s.setName, new Date(s.soldAt).toLocaleDateString("sv-SE", { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-base font-semibold tabular-nums">{formatPrice(s.salePriceOre)}</span>
                      <span className="text-[13px] font-semibold tabular-nums" style={{ color: res != null && res >= 0 ? TQ : GREY }}>
                        {res != null ? signKr(res) : "–"}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-[18px] text-[13px] leading-snug text-[#a1a1aa]">{tc("soldEmptyDesc")}</div>
          </>
        ))}

      </div>

      {/* välj flera: överst + åtgärderna nederst */}
      {selectMode &&
        mounted &&
        createPortal(
          <>
            <div className="fixed inset-x-0 top-0 z-[35] flex items-center justify-between border-b border-[#1f1f23] bg-black/[0.82] px-4 pb-2 backdrop-blur-xl lg:hidden" style={{ paddingTop: "calc(env(safe-area-inset-top) + 8px)" }} data-samling-select-top>
              <button type="button" onClick={exitSelect} aria-label={tc("gridSelectCancel")} className={`flex h-11 w-11 items-center justify-center rounded-full ${GLASS}`}>
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
              <div className="text-[17px] font-semibold tabular-nums">{t("selected", { count: pickedGroups.length })}</div>
              <div aria-hidden="true" className="w-11" />
            </div>
            <div className="fixed inset-x-0 bottom-0 z-[35] flex gap-2 border-t border-[#1f1f23] bg-black/[0.82] px-4 pt-3 backdrop-blur-xl lg:hidden" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" }} data-samling-select-bar>
              {many && (
                <button type="button" disabled={pickedLots.length === 0} onClick={() => openSheet("move")} className={`h-[52px] shrink-0 px-[18px] text-[15px] ${GLASS_BTN}`} style={{ opacity: pickedLots.length ? 1 : 0.4 }}>
                  {tp("move")}
                </button>
              )}
              <button type="button" disabled={pickedLots.length === 0} onClick={() => setCardLots([...pickedLots])} className={`h-[52px] shrink-0 px-[18px] text-[15px] ${GLASS_BTN}`} style={{ opacity: pickedLots.length ? 1 : 0.4 }}>
                {t("edit")}
              </button>
              <button
                type="button"
                disabled={pickedGroups.length === 0}
                onClick={() => startSell(pickedGroups.map((g) => toSellItem(lotsOldestFirst(g.lots)[0], lotsOldestFirst(g.lots))))}
                className="h-[52px] min-w-0 flex-1 whitespace-nowrap rounded-full text-[15px] font-semibold"
                style={pickedGroups.length ? { background: "#fafafa", color: "#0a0a0b" } : { background: "rgba(255,255,255,0.14)", color: GREY }}
              >
                {pickedGroups.length ? ts("sfSellPicked", { count: pickedGroups.length }) : t("pickSome")}
              </button>
            </div>
            <div className="fixed bottom-6 left-1/2 z-[35] hidden h-[72px] w-[min(880px,calc(100vw-80px))] -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/[0.12] bg-[rgba(24,24,27,0.9)] pl-[22px] pr-3 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl lg:flex" data-samling-select-desk>
              <button type="button" onClick={exitSelect} aria-label={tc("gridSelectCancel")} className="-ml-2.5 flex h-11 w-11 flex-none items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.06]">
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
              <span className="text-base font-semibold tabular-nums">{t("selected", { count: pickedGroups.length })}</span>
              <span className="flex-1" />
              {many && (
                <button type="button" disabled={pickedLots.length === 0} onClick={() => openSheet("move")} className={`h-12 px-5 text-[15px] ${GLASS_BTN}`} style={{ opacity: pickedLots.length ? 1 : 0.4 }}>
                  {tp("move")}
                </button>
              )}
              <button type="button" disabled={pickedLots.length === 0} onClick={() => setCardLots([...pickedLots])} className={`h-12 px-5 text-[15px] ${GLASS_BTN}`} style={{ opacity: pickedLots.length ? 1 : 0.4 }}>
                {t("edit")}
              </button>
              <button
                type="button"
                disabled={pickedGroups.length === 0}
                onClick={() => startSell(pickedGroups.map((g) => toSellItem(lotsOldestFirst(g.lots)[0], lotsOldestFirst(g.lots))))}
                className="h-12 whitespace-nowrap rounded-full px-6 text-[15px] font-semibold"
                style={pickedGroups.length ? { background: "#fafafa", color: "#0a0a0b" } : { background: "rgba(255,255,255,0.14)", color: GREY }}
              >
                {pickedGroups.length ? ts("sfSellPicked", { count: pickedGroups.length }) : t("pickSome")}
              </button>
            </div>
          </>,
          document.body
        )}

      {mounted && createPortal(sheets, document.body)}
      {mounted &&
        (sellOpen || sellItems.length > 0) &&
        createPortal(
          <SellFlow
            items={sellItems}
            open={sellOpen}
            communityV2={communityV2}
            source="collection"
            onClose={() => setSellOpen(false)}
            onListed={() => {
              exitSelect();
              router.refresh();
            }}
          />,
          document.body
        )}
      </div>
    </div>
  );
}
