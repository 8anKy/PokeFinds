"use client";

/**
 * SAMLINGENS SETSIDA (canvasens tavlor "Setsidan" och "Setsidan, Master set", ägarbeslut 2026-12-01):
 * varje kort i setet i nummerordning — de man HAR i färg, de man SAKNAR gråa. Orden Alla · Har ·
 * Saknar filtrerar, Kort · Master set byter till varje tryckning vi listar. Ett kort man har öppnar
 * kortets ark (samma som i samlingen), ett man saknar öppnar kortvyn där man köper eller bevakar.
 *
 * ⛔ Talen är set-kompletteringens (`getSetCompletion`): nämnaren för KORT är hela setet, för
 *    MASTER SET tryckningarna vi listar. Rutnätet ritar korten VI LISTAR — är setet större än vår
 *    lista stämmer talet ändå, det är bara rutorna som är färre.
 */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useToast } from "@/components/ui/toast";
import { SwipeBack } from "@/components/ui/swipe-back";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { openProductOverlay } from "@/lib/product-overlay-open";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { slabPaywallOptions } from "@/lib/slab-preview";
import { useCommunityV2 } from "@/lib/use-community-v2";
import type { PortfolioSummary } from "@/lib/portfolios-client";
import type { SellItem } from "@/components/features/sell-sheet";
import type { CollectionRow } from "../../collection-row";
import { SamlingCardSheet } from "../../samling-v2-card-sheet";
import { SamlingSheetLayer } from "../../samling-v2-panel";
import { v2Price } from "../../samling-v2-logic";
import { toSellItem } from "../../sell-item";

const TQ = "#2dd4bf";
const GREY = "#a1a1aa";
const SellFlow = dynamic(() => import("@/components/features/scanner-v2-sell").then((m) => m.ScanSellFlow), { ssr: false });

export interface SetTile {
  key: string;
  cardId: string;
  /** Tryckningens produkt (Master set), annars null. */
  productId: string | null;
  name: string;
  number: string;
  imageUrl: string | null;
  slug: string | null;
  /** "Reverse Holo" … — null = ordinarie tryckning. */
  variant: string | null;
  has: boolean;
}

export interface SamlingSetViewProps {
  name: string;
  logoUrl: string | null;
  cards: SetTile[];
  /** Varje tryckning vi listar. Tom lista = setet har inget master set att visa. */
  printings: SetTile[];
  totals: { cards: number; ownedCards: number; printings: number; ownedPrintings: number };
  valueOre: number;
  /** Användarens köp av kort ur setet (för kortets ark). */
  rows: CollectionRow[];
  portfolios: PortfolioSummary[];
  isPro: boolean;
}

function Word(props: { on: boolean; onClick: () => void; children: React.ReactNode; size?: number }) {
  return (
    <button type="button" onClick={props.onClick} aria-pressed={props.on} className="flex h-11 items-center whitespace-nowrap font-semibold" style={{ fontSize: props.size ?? 14, color: props.on ? "#fafafa" : GREY }}>
      <span className="pb-1.5" style={{ borderBottom: `2px solid ${props.on ? TQ : "transparent"}` }}>
        {props.children}
      </span>
    </button>
  );
}

export function SamlingSetView(props: SamlingSetViewProps) {
  const t = useTranslations("CollectionV2");
  const tc = useTranslations("Collection");
  const tset = useTranslations("SetProgress");
  const ts = useTranslations("Scanner");
  const router = useRouter();
  const { toast } = useToast();
  const communityV2 = useCommunityV2();
  const hasMaster = props.printings.length > 0 && props.totals.printings > props.totals.cards;
  const [mode, setMode] = useState<"cards" | "master">("cards");
  const [filter, setFilter] = useState<"all" | "has" | "missing">("all");
  const [cardLots, setCardLots] = useState<CollectionRow[] | null>(null);
  const [sellItems, setSellItems] = useState<SellItem[]>([]);
  const [sellOpen, setSellOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const master = mode === "master" && hasMaster;
  const tiles = master ? props.printings : props.cards;
  const owned = master ? props.totals.ownedPrintings : props.totals.ownedCards;
  const total = master ? props.totals.printings : props.totals.cards;
  const shown = useMemo(() => tiles.filter((c) => filter === "all" || (filter === "has") === c.has), [tiles, filter]);
  const ratio = total > 0 ? Math.min(1, owned / total) : 0;

  const tap = (c: SetTile) => {
    const lots = c.has ? props.rows.filter((r) => r.cardId === c.cardId && (!master || c.variant == null || r.productId === c.productId)) : [];
    if (lots.length > 0) {
      setCardLots(lots);
      return;
    }
    if (c.slug) {
      if (!openProductOverlay(c.slug)) router.push(`/produkter/${c.slug}`);
    }
  };
  const viewProduct = (lot: CollectionRow) => {
    if (lot.slug) {
      if (!openProductOverlay(lot.slug)) router.push(`/produkter/${lot.slug}`);
    } else toast({ title: tc("gridNoProductTitle"), description: tc("gridNoProductDesc"), variant: "error" });
  };
  const sellLot = (lot: CollectionRow) => {
    const stack = props.rows.filter((r) => r.cardId === lot.cardId && r.productId === lot.productId && r.condition === lot.condition && r.gradingCompany === lot.gradingCompany && r.grade === lot.grade);
    const item = toSellItem(stack[0] ?? lot, stack.length ? stack : [lot]);
    if (item.copies?.length && item.copies.every((c) => c.listed)) {
      toast({ title: ts("sfAllListed") });
      return;
    }
    setSellItems([item]);
    setSellOpen(true);
  };

  return (
    <SwipeBack fallback="/samling" coverViewport restLayer={false}>
      <div className="mx-auto max-w-7xl px-4 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6" data-samling-set>
        <SubpageHeader title={<span className="sr-only">{props.name}</span>} fallback="/samling" />

        <div className="lg:flex lg:items-center lg:gap-7">
          <div className="flex flex-col items-center lg:flex-none lg:flex-row lg:gap-7">
            {props.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={props.logoUrl} alt={props.name} draggable={false} className="h-[84px] w-[210px] object-contain lg:h-[68px] lg:w-[170px] lg:object-left" />
            ) : (
              <div className="text-2xl font-bold tracking-tight">{props.name}</div>
            )}
            <div className="mt-4 w-full lg:mt-0 lg:w-[300px]">
              <div className="flex items-baseline justify-center gap-2 lg:justify-start">
                <span className="text-[30px] font-bold leading-none tracking-[-0.03em] tabular-nums">{total > 0 ? tset("countOf", { owned, total }) : "–"}</span>
                <span className="text-sm text-[#a1a1aa]">{master ? t("setPrintings") : t("setCards")}</span>
              </div>
              <div aria-hidden="true" className="relative mt-3.5 h-1 overflow-hidden rounded-sm bg-[#26262b] lg:mt-2.5">
                <div className="absolute inset-y-0 left-0 rounded-sm" style={{ width: `${Math.max(1, Math.round(ratio * 100))}%`, background: TQ }} />
              </div>
            </div>
          </div>
          {props.valueOre > 0 && (
            <div className="mt-3.5 flex items-baseline justify-between lg:mt-0 lg:flex-none lg:flex-col lg:gap-[3px]">
              <span className="text-sm text-[#a1a1aa] lg:text-xs">{t("setYourValue")}</span>
              <span className="text-[17px] font-bold tabular-nums lg:text-xl">{v2Price(props.valueOre)}</span>
            </div>
          )}
          <div className="mt-2.5 flex items-center justify-between border-b border-[#1f1f23] lg:mt-0 lg:flex-1 lg:justify-end lg:gap-6 lg:border-b-0">
            <div className="flex gap-3.5 lg:gap-4" role="group" aria-label={t("setFilterLabel")}>
              <Word on={filter === "all"} onClick={() => setFilter("all")}>
                {t("setAll")}
              </Word>
              <Word on={filter === "has"} onClick={() => setFilter("has")}>
                {t("setHas", { count: owned })}
              </Word>
              <Word on={filter === "missing"} onClick={() => setFilter("missing")}>
                {t("setMissing", { count: Math.max(0, total - owned) })}
              </Word>
            </div>
            {hasMaster && (
              <div className="flex gap-3 lg:gap-3.5" role="group" aria-label={tset("measureLabel")}>
                <Word on={!master} onClick={() => setMode("cards")} size={13}>
                  {tset("measureCards")}
                </Word>
                <Word on={master} onClick={() => setMode("master")} size={13}>
                  {tset("measureMaster")}
                </Word>
              </div>
            )}
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="pt-16 text-center text-[15px] text-[#a1a1aa]">{filter === "has" ? t("setNoneOwned") : t("setNoneMissing")}</div>
        ) : (
          <div className="mt-3.5 grid grid-cols-4 gap-x-2 gap-y-3 sm:grid-cols-6 lg:mt-6 lg:grid-cols-12 lg:gap-x-3 lg:gap-y-4">
            {shown.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => tap(c)}
                aria-label={`${c.name} ${c.number}${c.variant ? ` ${c.variant}` : ""}, ${c.has ? t("setHasOne") : t("setMissingOne")}`}
                className="flex flex-col gap-1 text-left"
                data-set-tile={c.has ? "has" : "missing"}
              >
                <span className="relative block w-full overflow-hidden rounded-[5px] bg-[#121214]" style={{ aspectRatio: "63 / 88" }}>
                  {c.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={c.imageUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="absolute inset-0 h-full w-full object-cover"
                      style={c.has ? undefined : { filter: "grayscale(1)", opacity: 0.32 }}
                    />
                  )}
                  {c.variant && (
                    <span className="absolute bottom-1 left-1 flex h-4 max-w-[calc(100%-8px)] items-center truncate rounded-full border border-white/[0.18] bg-[rgba(10,10,11,0.74)] px-[5px] text-[9px] font-bold tracking-wide text-[#d4d4d8]">
                      {c.variant === "Reverse Holo" ? "RH" : c.variant}
                    </span>
                  )}
                </span>
                <span className="text-[11px] font-semibold tabular-nums" style={{ color: c.has ? "#fafafa" : "#71717a" }}>
                  {c.number}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {mounted &&
        createPortal(
          <SamlingSheetLayer active={!!cardLots}>
            <SamlingCardSheet
              lots={cardLots}
              portfolios={props.portfolios}
              isPro={props.isPro}
              onViewProduct={viewProduct}
              onSell={sellLot}
              onClosed={(res) => {
                setCardLots(null);
                if (res.removed > 0 || res.failed > 0) {
                  toast({ title: res.failed > 0 ? tc("gridPartialTitle") : t("removedToast", { count: res.removed }), variant: res.failed > 0 ? "error" : "success" });
                } else if (res.changed && !res.favOnly) toast({ title: tc("updatedToast"), variant: "success" });
                if (res.graded && !props.isPro) window.setTimeout(() => openPaywallOrNavigate(router, slabPaywallOptions(res.graded!)), 350);
                if (res.changed) router.refresh();
              }}
            />
          </SamlingSheetLayer>,
          document.body
        )}
      {mounted &&
        (sellOpen || sellItems.length > 0) &&
        createPortal(
          <SellFlow items={sellItems} open={sellOpen} communityV2={communityV2} source="collection" onClose={() => setSellOpen(false)} onListed={() => router.refresh()} />,
          document.body
        )}
    </SwipeBack>
  );
}
