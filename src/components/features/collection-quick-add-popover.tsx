"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";
import { parseKronorToOre } from "@/lib/purchase-price";
import { hapticGlide } from "@/lib/haptics";
import { hasAuthHint } from "@/lib/auth-hint";
import { getSharedSession } from "@/lib/client-session";
import { openPaywallOrNavigate } from "@/lib/paywall";
import {
  PRICED_CONDITIONS,
  priceForCondition,
  type ConditionPriceTable,
  type PricedCondition,
} from "@/lib/condition-prices";
import {
  COLLECTION_GRADING_ISSUERS,
  collectionGrading,
  gradesForCollectionIssuer,
  gradingPayload,
} from "@/lib/graded-slab";
import { gradedSoldValue, type GradedSalePoint } from "@/lib/graded-value";
import { FREE_PORTFOLIO_LIMIT, PRO_PORTFOLIO_LIMIT } from "@/lib/portfolio-limit";
import { PortfolioCreateSheet } from "@/components/features/portfolio-sheets";
import {
  loadPortfolios,
  preferredPortfolioId,
  setLastPortfolioId,
  type PortfolioSummary,
} from "@/lib/portfolios-client";
import { IconCards, IconCheck, IconPackage, IconPlus } from "@/components/ui/icons";
import type { GradedHistory } from "@/services/graded";

export interface QuickAddDraft {
  quantity: number;
  /** Öre, heltal. Utelämnas helt när fältet lämnats blankt (≠ 0 kr). */
  purchasePrice?: number;
  /** "YYYY-MM-DD" — bara när användaren valt något annat än idag (2026-10-25). */
  purchaseDate?: string;
  /** Pärm att spara i. Utelämnad = standardpärmen. */
  portfolioId?: string;
  /** Gradering — bara när BÅDE bolag och betyg valts (2026-10-15). */
  gradingCompany?: string;
  grade?: string;
  /** Skick (2026-10-23, väljs redan vid tillägg). Bara för kort; utelämnat = NM (schemats default). */
  condition?: PricedCondition;
  /** Vald tryckning när den skiljer sig från produkten arket öppnades för. */
  productId?: string;
}

/** Det kvittot efter tillägget behöver (toasten säger VAR kortet hamnade och hur många man nu har). */
export interface QuickAddMeta {
  portfolioName: string | null;
  /** "Near Mint" / "PSA 10" / null för förseglat. */
  detailLabel: string | null;
  /** Antal av produkten man ägde innan (null = okänt). */
  ownedBefore: number | null;
}

/** En tryckning arket kan spara som (produkten själv först). */
export interface QuickAddVariantOption {
  productId: string;
  /** Syskonets slug — graderade affärer hämtas per tryckning. Valfri (äldre anropare). */
  slug?: string;
  /** `null` = vanlig version. */
  label: string | null;
  /** Rubrikpriset i öre — NM-raden. */
  headlinePrice: number | null;
  conditionPrices: ConditionPriceTable | null;
}

/** Produkten arket öppnades för. Utan `slug` hämtar arket ingenting själv. */
export interface QuickAddProduct {
  id: string;
  slug?: string;
  title: string;
  imageUrl?: string | null;
}

interface CollectionQuickAddSheetProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (draft: QuickAddDraft, meta: QuickAddMeta) => void;
  /** Sparar just nu → knappen låses så ett dubbeltryck inte lägger till två gånger. */
  saving?: boolean;
  /** Skickas vidare till arket (t.ex. `sm:mx-auto sm:max-w-md` på produktsidan). */
  panelClassName?: string;
  /** Kort (inte förseglat): skick, gradering och tryckning. */
  gradeable?: boolean;
  product?: QuickAddProduct;
  /**
   * Tryckningar att välja mellan (produktsidan har dem redan). Första posten = produkten
   * själv. Utelämnat ⇒ arket hämtar dem ur produktens detalj-payload när det öppnas.
   */
  variantOptions?: QuickAddVariantOption[];
}

/** Det arket läser ur `/api/products/[slug]/detail` (delad, cachad payload). */
interface DetailSlice {
  id: string;
  slug: string;
  title: string;
  imageUrl: string | null;
  variantLabel?: string | null;
  conditionPrices?: ConditionPriceTable | null;
  variants: { id?: string; slug: string; label: string | null; lowestPrice: number | null; conditionPrices?: ConditionPriceTable | null }[];
  stats: { lowestPrice: number | null };
  set: { name: string } | null;
  facts: { releaseDate: string | null } | null;
}

interface OwnedSummary {
  total: number;
  groups: { quantity: number; condition: string; gradingCompany: string | null; grade: string | null; portfolioId: string | null }[];
}

/** API:t (`/api/collection`) tar quantity 1..10000 — samma tak här, annars 400. */
const MAX_QTY = 10000;
/** Skickens kortnamn i ordraden (bäst först) — Cardmarkets förkortningar, lika på båda språken. */
const CONDITION_SHORT: Record<PricedCondition, string> = {
  MINT: "M",
  NEAR_MINT: "NM",
  EXCELLENT: "EX",
  GOOD: "GD",
  LIGHT_PLAYED: "LP",
  PLAYED: "PL",
  POOR: "PO",
};
/** Knapptextens snittbredd per tecken i em (halvfet, tabellsiffror) — mätt ~0,45, med marginal. */
const CTA_CHAR_EM = 0.48;
/** Arkets yta: samma mörka platta och rundning som appens övriga nya ark. */
const SHEET_PANEL = "w-full rounded-t-[28px] bg-[#121214]";
/** Bred skärm utan egen klass från anroparen: samma smala, centrerade ark som produktsidan ger. */
const WIDE_PANEL = "sm:mx-auto sm:max-w-md";
/** Visningsnamn per lagrat bolag — "Beckett" lagras som förut men heter BGS i raden. */
const ISSUER_LABEL: Record<string, string> = { Beckett: "BGS" };
/** Tidigaste valbara köpdag när setets släppdatum är okänt (första TCG-släppet). */
const EARLIEST_DATE = "1996-10-20";

/** Arket glider upp på 0,28 s (`animate-slide-up`); svar som kommer under tiden väntar så här länge. */
const SHEET_SETTLE_MS = 320;

/**
 * Tryckningarna arket låter användaren välja mellan: produkten själv FÖRST (förvald),
 * sedan syskonen som har ett id (äldre cachade payloads saknar det ⇒ de hoppas över).
 */
export function variantOptionsOf(
  productId: string,
  variantLabel: string | null,
  headlinePrice: number | null,
  conditionPrices: ConditionPriceTable | null,
  variants: DetailSlice["variants"],
  slug?: string
): QuickAddVariantOption[] {
  const siblings = variants.filter((v): v is typeof v & { id: string } => typeof v.id === "string");
  return [
    { productId, slug, label: variantLabel, headlinePrice, conditionPrices },
    ...siblings.map((v) => ({
      productId: v.id,
      slug: v.slug,
      label: v.label,
      headlinePrice: v.lowestPrice,
      conditionPrices: v.conditionPrices ?? null,
    })),
  ];
}

/* ───────────────────────────── datum ───────────────────────────── */

interface Ymd {
  y: number;
  m: number; // 0–11
  d: number;
}
const ymdKey = (v: Ymd) => v.y * 10000 + v.m * 100 + v.d;
const toIso = (v: Ymd) => `${v.y}-${String(v.m + 1).padStart(2, "0")}-${String(v.d).padStart(2, "0")}`;
function localToday(): Ymd {
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth(), d: n.getDate() };
}
function addDays(v: Ymd, days: number): Ymd {
  const t = new Date(v.y, v.m, v.d + days);
  return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
}
function parseIsoDay(iso: string | null | undefined): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}

type DateChoice = "today" | "yesterday" | "week" | "pick";

/**
 * TILLÄGGSARKET — upplägg "5b-K2" (ägarbeslut 2026-12-01). Uppifrån och ned: kortets konst
 * som ett mjukt sken bakom arkets överdel; bilden (kortet lätt lutat) med Rått | Graderat,
 * namnet och värdet bredvid; EN rad skickord (graderat: bolag + betyg som två rullande
 * ordrader); en rad små glaschips (version, pärm, köpt för); med ett inköpspris datumorden
 * och vinsten mot värdet; "Du har redan …"; sist antalet bredvid den enda vita knappen.
 *
 * ⛔ TEXTREGLER (ägaren): ingen rad under priset för råa kort, förseglat eller ett graderat
 *    kort som HAR ett graderat pris — bara när graderat pris saknas. Inget "≈" någonstans,
 *    ingen annan hjälptext. En accent: turkos bara på det valda, exakt en vit knapp.
 *
 * Datat: payloaden hämtas när arket öppnas från ett rutnät (produktsidan skickar
 * tryckningarna direkt). ⛔ Graderat värde = SÅLT, samma dom som samlingen
 * (`gradedSoldValue`), och bara för Pro — gratis ser det ograderade värdet.
 * Version, pärm och datum väljs i ark som glider upp (samma BottomSheet).
 */
export function CollectionQuickAddPopover({
  open,
  onClose,
  onConfirm,
  saving = false,
  panelClassName,
  gradeable = false,
  product,
  variantOptions: variantOptionsProp,
}: CollectionQuickAddSheetProps) {
  const t = useTranslations("Product");
  const tCond = useTranslations("Condition");
  const tDetail = useTranslations("Detail");
  const locale = useLocale();
  const router = useRouter();

  const [mode, setMode] = useState<"raw" | "graded">("raw");
  const [condition, setCondition] = useState<PricedCondition>("NEAR_MINT");
  const [company, setCompany] = useState<string>("PSA");
  const [grade, setGrade] = useState<string>("10");
  const [variantId, setVariantId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [priceText, setPriceText] = useState("");
  const [showError, setShowError] = useState(false);
  const [dateChoice, setDateChoice] = useState<DateChoice>("today");
  const [picked, setPicked] = useState<Ymd | null>(null);
  const [picker, setPicker] = useState<"version" | "portfolio" | "date" | null>(null);

  const [detail, setDetail] = useState<DetailSlice | null>(null);
  const [owned, setOwned] = useState<OwnedSummary | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [gradedHistory, setGradedHistory] = useState<Record<string, GradedHistory[]>>({});
  const [portfolios, setPortfolios] = useState<PortfolioSummary[]>([]);
  const [canCreate, setCanCreate] = useState(true);
  const [portfolioId, setPortfolioId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const slug = product?.slug;
  /** Löses upp när arket glidit färdigt — se utgångsläget nedan. */
  const settledRef = useRef<Promise<void>>(Promise.resolve());

  // Utgångsläget varje gång arket öppnas: rått, NM, 1 ex, inget pris. Pärmen MINNS —
  // den som fyller "Byteshögen" vill inte välja om per kort.
  useEffect(() => {
    if (!open) return;
    setMode("raw");
    setCondition("NEAR_MINT");
    setCompany("PSA");
    setGrade("10");
    setVariantId(null);
    setQuantity(1);
    setPriceText("");
    setShowError(false);
    setDateChoice("today");
    setPicked(null);
    setPicker(null);
    let active = true;
    // ⛔ Inget svar får rita om arket MEDAN det glider upp (ägaren 2026-12-01: "a bit laggy"): pärmar,
    // konto, tryckningar och "Du har redan" kom mitt i rörelsen och flyttade om innehållet ruta för ruta.
    // Frågorna skickas direkt, men svaren läggs in först när arket står stilla.
    const settled = new Promise<void>((resolve) => window.setTimeout(resolve, SHEET_SETTLE_MS));
    settledRef.current = settled;
    loadPortfolios()
      .then(async (p) => {
        await settled;
        if (!active) return;
        setPortfolios(p.portfolios);
        setCanCreate(p.canCreate);
        setPortfolioId(preferredPortfolioId(p.portfolios));
      })
      .catch(() => undefined);
    if (hasAuthHint()) {
      void getSharedSession().then(async (s) => {
        await settled;
        if (active) setIsPro(!!s?.user?.isPro);
      });
    }
    if (slug) {
      fetch(`/api/products/${slug}/detail`)
        .then((r) => (r.ok ? (r.json() as Promise<DetailSlice>) : null))
        .then(async (d) => {
          await settled;
          if (active && d) setDetail(d);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [open, slug]);

  const variantOptions = useMemo<QuickAddVariantOption[]>(() => {
    if (variantOptionsProp && variantOptionsProp.length > 0) return variantOptionsProp;
    if (!detail || !product) return [];
    return variantOptionsOf(
      product.id,
      detail.variantLabel ?? null,
      detail.stats.lowestPrice,
      detail.conditionPrices ?? null,
      gradeable ? detail.variants : [],
      detail.slug
    );
  }, [variantOptionsProp, detail, product, gradeable]);

  const selected = variantOptions.find((o) => o.productId === variantId) ?? variantOptions[0] ?? null;
  const selectedProductId = selected?.productId ?? product?.id ?? null;
  const selectedSlug = selected?.slug ?? slug;

  // "Du har redan …" — per vald tryckning (det är den posten hamnar på).
  useEffect(() => {
    if (!open || !selectedProductId || !hasAuthHint()) {
      setOwned(null);
      return;
    }
    let active = true;
    fetch(`/api/collection/owned?productId=${encodeURIComponent(selectedProductId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<OwnedSummary>) : null))
      .then(async (o) => {
        await settledRef.current;
        if (active) setOwned(o);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, selectedProductId]);

  // Graderade affärer: bara Pro (routen kontrollerar planen), bara när läget väljs.
  useEffect(() => {
    if (!open || mode !== "graded" || !isPro || !selectedSlug || gradedHistory[selectedSlug]) return;
    let active = true;
    fetch(`/api/products/${selectedSlug}/graded`)
      .then((r) => (r.ok ? (r.json() as Promise<{ history?: GradedHistory[] }>) : null))
      .then((g) => active && g && setGradedHistory((prev) => ({ ...prev, [selectedSlug]: g.history ?? [] })))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, mode, isPro, selectedSlug, gradedHistory]);

  const sealed = !gradeable;
  const graded = gradeable && mode === "graded";
  const headline = selected?.headlinePrice ?? detail?.stats.lowestPrice ?? null;
  const nm = priceForCondition(selected?.conditionPrices ?? null, "NEAR_MINT", headline).ore;
  const rawRow = priceForCondition(selected?.conditionPrices ?? null, condition, headline);
  const gradingValue = collectionGrading(company, grade);
  const soldValue = useMemo(() => {
    if (!graded || !gradingValue || gradingValue.issuer === "OTHER" || !selectedSlug) return null;
    const history = gradedHistory[selectedSlug] ?? [];
    const group = history.find((h) => h.issuer === gradingValue.issuer && h.gradeTenths === gradingValue.gradeTenths);
    if (!group) return null;
    const points: GradedSalePoint[] = [
      ...group.soldEbay.map((p) => ({ source: "ebay", price: p.price, soldAt: p.date })),
      ...group.sold.map((p) => ({ source: "tradera", price: p.price, soldAt: p.date })),
    ];
    return gradedSoldValue(points);
  }, [graded, gradingValue, selectedSlug, gradedHistory]);

  const gradingLabel = `${ISSUER_LABEL[company] ?? company} ${grade}`;
  const estimated = graded && soldValue == null;
  const unit = sealed ? headline : graded ? (soldValue?.valueOre ?? nm) : rawRow.ore;
  /** Raden under priset — BARA när ett graderat kort saknar graderat pris (ägarbeslut 2026-12-01). */
  const note = graded && soldValue == null ? (isPro ? t("addCaptionNoSales", { grading: gradingLabel }) : t("addCaptionGradedPro")) : null;

  const parsed = parseKronorToOre(priceText);
  const priceInvalid = parsed.kind === "invalid";
  const paidOre = parsed.kind === "ok" ? parsed.ore : null;
  const diff = paidOre != null && paidOre > 0 && unit != null ? unit - paidOre : null;
  const total = unit != null ? unit * Math.max(1, quantity) : null;

  const today = localToday();
  const release = parseIsoDay(detail?.facts?.releaseDate) ?? parseIsoDay(EARLIEST_DATE)!;
  const chosenDate: Ymd | null =
    dateChoice === "yesterday" ? addDays(today, -1) : dateChoice === "week" ? addDays(today, -7) : dateChoice === "pick" ? picked : null;

  const portfolioName = (id: string | null) =>
    (id ? portfolios.find((p) => p.id === id) : portfolios.find((p) => p.isDefault))?.name ?? null;
  const shownPortfolio = portfolios.find((p) => p.id === portfolioId) ?? portfolios.find((p) => p.isDefault) ?? null;

  const ownedLine = (() => {
    if (!owned || owned.total === 0) return null;
    const text = t("ownedTotal", { count: owned.total });
    if (owned.groups.length !== 1) return { text, sub: null };
    const g = owned.groups[0];
    const what = g.gradingCompany && g.grade
      ? `${ISSUER_LABEL[g.gradingCompany] ?? g.gradingCompany} ${g.grade}`
      : g.condition === "SEALED"
        ? null
        : tCond(g.condition);
    const where = portfolios.length > 1 ? portfolioName(g.portfolioId) : null;
    const sub = [what, where].filter(Boolean).join(" · ");
    return { text, sub: sub || null };
  })();

  const step = (delta: number) => setQuantity((q) => Math.min(MAX_QTY, Math.max(1, (q || 1) + delta)));

  function confirm() {
    if (priceInvalid) {
      setShowError(true);
      return;
    }
    const grading = graded ? gradingPayload(company, grade) : {};
    onConfirm(
      {
        quantity: Math.min(MAX_QTY, Math.max(1, quantity || 1)),
        // Blankt fält utelämnas HELT. `0` betyder "köpt gratis" och är ett påstående;
        // blankt betyder "vet inte" — portföljens vinst utesluter poster utan pris med flit.
        ...(parsed.kind === "ok" ? { purchasePrice: parsed.ore } : {}),
        // Idag skickas inte: tjänsten faller redan tillbaka på skapandedagen.
        ...(parsed.kind === "ok" && chosenDate ? { purchaseDate: toIso(chosenDate) } : {}),
        ...(portfolios.length > 1 && portfolioId ? { portfolioId } : {}),
        ...grading,
        ...(gradeable && !graded ? { condition } : {}),
        // Bara när användaren bytt tryckning; annars sparas produkten arket öppnades för.
        ...(selected && selected.productId !== variantOptions[0]?.productId ? { productId: selected.productId } : {}),
      },
      {
        portfolioName: shownPortfolio?.name ?? null,
        detailLabel: sealed ? null : graded ? gradingLabel : tCond(condition),
        ownedBefore: owned ? owned.total : null,
      }
    );
  }

  const title = detail?.title ?? product?.title ?? "";
  const imageUrl = detail?.imageUrl ?? product?.imageUrl ?? null;
  const cta = [
    quantity > 1 ? t("addCtaN", { count: quantity }) : t("quickAddConfirm"),
    ...(total != null ? [formatPrice(total)] : []),
  ].join(" · ");
  const gain = diff != null ? diff * Math.max(1, quantity) : null;
  const gainText = gain != null ? `${gain >= 0 ? "+" : "−"}${formatPrice(Math.abs(gain))}` : null;
  const panel = cn(SHEET_PANEL, panelClassName ?? WIDE_PANEL);

  const companyRow = COLLECTION_GRADING_ISSUERS as readonly string[];
  const gradeRow = gradesForCollectionIssuer(company);

  return (
    <>
      <BottomSheet
        open={open}
        title={t("quickAddTitle")}
        onClose={onClose}
        closeLabel={t("quickAddCancel")}
        bare
        panelClassName={cn("max-h-[94%]", panel)}
        background={
          imageUrl ? (
            // Kortets konst som ett mjukt sken bakom arkets överdel, tonat ned i arkets egen yta.
            <div className="absolute inset-x-0 top-0 h-[200px] overflow-hidden">
              {/* ⛔ Skenet ritas LITET och skalas upp tio gånger (ägaren 2026-12-01: arket hackade när det
                  gled upp). En 60 px-oskärpa över en yta större än arket fick räknas om medan arket rörde
                  sig; samma sken ur en hundradel så många bildpunkter (6 px oskärpa × 10) kostar nästan
                  ingenting. `will-change` håller ytan liten i stället för att rita om den i full storlek. */}
              <div className="absolute -left-[40%] -top-[120px] w-[18%] origin-top-left scale-[10] will-change-transform">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl} alt="" className="block w-full max-w-none opacity-[0.32] blur-[6px] saturate-[1.4]" />
              </div>
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(180deg, rgba(18,18,20,0.1) 0%, rgba(18,18,20,0.6) 55%, rgb(18,18,20) 100%)",
                }}
              />
            </div>
          ) : null
        }
        footer={
          // Antalet bredvid arkets ENDA vita knapp. Foten ligger fast: knappen syns även med tangentbordet uppe.
          <div className="-mt-1.5 flex gap-2">
            <div className="flex h-[52px] shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.06] px-1.5">
              <StepButton label={t("decreaseQuantity")} disabled={quantity <= 1} onClick={() => step(-1)}>
                <path d="M6 12h12" />
              </StepButton>
              <input
                type="text"
                inputMode="numeric"
                aria-label={t("quantity")}
                value={quantity === 0 ? "" : quantity}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "");
                  setQuantity(digits ? Math.min(MAX_QTY, Number(digits)) : 0);
                }}
                onBlur={() => setQuantity((q) => (q >= 1 ? q : 1))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                enterKeyHint="done"
                style={{ width: `${Math.max(2, String(quantity || "").length) + 0.6}ch` }}
                className="min-w-[26px] bg-transparent p-0 text-center text-[17px] font-bold tabular-nums text-ink outline-none"
              />
              <StepButton label={t("increaseQuantity")} disabled={quantity >= MAX_QTY} onClick={() => step(1)}>
                <path d="M12 6v12M6 12h12" />
              </StepButton>
            </div>
            <button
              type="button"
              onClick={confirm}
              disabled={saving}
              // Knappen är sin egen mätbehållare: en lång text ("Lägg till 2 st · 33 520 kr" på en smal telefon)
              // krymper stilen i stället för att kapa priset. Äldre webbvyer utan `cqw` behåller 16 px + kapning.
              style={{ containerType: "inline-size" }}
              className="h-[52px] min-w-0 flex-1 rounded-full bg-ink px-3 text-base font-semibold tabular-nums text-surface transition-opacity active:opacity-90 disabled:opacity-50"
            >
              <span className="block truncate" style={{ fontSize: `clamp(11px, calc(100cqw / ${(cta.length * CTA_CHAR_EM).toFixed(2)}), 16px)` }}>
                {cta}
              </span>
            </button>
          </div>
        }
      >
        {/* Huvudet: bilden · Rått | Graderat · namnet · värdet (+ slab-chip) */}
        <div className="flex min-h-[112px] items-center gap-4">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl}
              alt={title}
              className={cn(
                "block max-h-[108px] shrink-0 object-contain drop-shadow-[0_12px_14px_rgba(0,0,0,0.7)]",
                sealed ? "w-[92px]" : "w-[76px] -rotate-[4deg] rounded-md"
              )}
            />
          ) : (
            <div
              className={cn(
                "grid shrink-0 place-items-center bg-surface-overlay text-ink-faint",
                sealed ? "h-[92px] w-[92px] rounded-2xl" : "aspect-[5/7] w-[76px] -rotate-[4deg] rounded-md"
              )}
            >
              {sealed ? <IconPackage size={32} /> : <IconCards size={26} />}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {sealed ? (
              <div className="mb-0.5 text-[13px] text-ink-muted">{t("quickAddTitle")}</div>
            ) : (
              <div role="radiogroup" aria-label={t("addTypeAria")} className="-mt-2 flex gap-[18px]">
                {(["raw", "graded"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={cn("h-10 shrink-0 text-sm font-semibold transition-colors", mode === m ? "text-ink" : "text-ink-muted")}
                  >
                    <span className={cn("whitespace-nowrap border-b-2 pb-1", mode === m ? "border-holo-cyan" : "border-transparent")}>
                      {m === "raw" ? t("addRaw") : t("addGraded")}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {/* En rad som i ritningen; ett långt produktnamn får två i stället för att kapas mitt i. */}
            <div className="line-clamp-2 text-[17px] font-bold leading-[1.2] tracking-[-0.02em] text-ink">{title}</div>
            <div className="mt-[3px] flex items-center gap-2">
              <span className={cn("text-[22px] font-bold tracking-[-0.02em] tabular-nums", estimated ? "text-ink-muted" : "text-ink")}>
                {unit != null ? formatPrice(unit) : "–"}
              </span>
              {graded && (
                <span className="inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-full border border-holo-cyan/50 px-2 text-xs font-bold text-holo-cyan">
                  {gradingLabel}
                </span>
              )}
            </div>
            {note && <div className="mt-px text-xs text-ink-muted">{note}</div>}
            {/* "Du har redan …" bor i HUVUDET, i en rad som alltid tar sin plats (ägaren 2026-12-01: arket
                växte en bråkdels sekund efter att det öppnats, när svaret om samlingen kom). Platsen finns
                från början — tom tills svaret kommer, tom för den som inte äger kortet — så arkets höjd
                ändras aldrig av svaret. ⛔ Lägg inte tillbaka den som en egen rad ovanför knappen. */}
            <div className="mt-0.5 flex h-[18px] items-center">
              {ownedLine && (
                <a href="/samling" className="-my-3 flex min-w-0 items-center gap-1.5 py-3 text-xs text-ink">
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="shrink-0 text-holo-cyan"
                  >
                    <rect x="4" y="3" width="12" height="16" rx="2" />
                    <path d="M8 21h10a2 2 0 0 0 2-2V8" />
                  </svg>
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{ownedLine.text}</span>
                    {ownedLine.sub && <span className="text-ink-muted"> · {ownedLine.sub}</span>}
                  </span>
                  <span className="shrink-0 font-semibold text-holo-cyan">{t("ownedShow")}</span>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Ordraderna: skick (rått) eller bolag + betyg (graderat) */}
        {!sealed && (
          <div className="mt-1.5 flex flex-col">
            {graded ? (
              <>
                <WordRow
                  label={t("addCompanyAria")}
                  options={companyRow.map((c) => ({ value: c, label: ISSUER_LABEL[c] ?? c }))}
                  value={company}
                  gap="gap-5"
                  onPick={(next) => {
                    setCompany(next);
                    if (!gradesForCollectionIssuer(next).includes(grade)) setGrade("10");
                  }}
                />
                <WordRow
                  label={t("addGradeAria")}
                  options={gradeRow.map((g) => ({ value: g, label: g }))}
                  value={grade}
                  gap="gap-[18px]"
                  onPick={setGrade}
                />
              </>
            ) : (
              <WordRow
                label={t("quickAddCondition")}
                options={PRICED_CONDITIONS.map((c) => ({ value: c, label: CONDITION_SHORT[c], name: tCond(c) }))}
                value={condition}
                spread
                onPick={setCondition}
              />
            )}
          </div>
        )}

        {/* Chipsen: version · pärm · köpt för */}
        <div className="-mx-[18px] mt-1.5 flex gap-2 overflow-x-auto px-[18px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {!sealed && (
            <Chip label={t("version")} onClick={() => setPicker("version")}>
              {selected?.label ?? t("versionRegular")}
            </Chip>
          )}
          <Chip label={t("quickAddPortfolio")} onClick={() => setPicker("portfolio")}>
            {shownPortfolio?.name ?? t("defaultPortfolio")}
          </Chip>
          <label
            className={cn(
              "flex h-10 shrink-0 cursor-text items-center gap-1 rounded-full border bg-white/[0.06] px-3.5",
              paidOre != null ? "border-holo-cyan/50" : showError && priceInvalid ? "border-fall" : "border-white/10"
            )}
          >
            <input
              type="text"
              // Svenska tangentbord ger komma; "decimal" visar det, "numeric" gör det inte.
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              placeholder={t("boughtFor")}
              aria-label={t("boughtForAria")}
              value={priceText}
              aria-invalid={showError && priceInvalid}
              onChange={(e) => {
                setPriceText(e.target.value);
                setShowError(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
              }}
              // Rymmer platshållaren och växer med beloppet. 16 px på pekskärm (under det zoomar iOS in vid
              // fokus — samma regel som globals.css sätter på alla fält), chipens 14 px med mus.
              style={{ width: `max(4.3em, ${priceText.length + 1}ch)` }}
              className="h-6 min-w-0 bg-transparent p-0 text-base font-semibold tabular-nums text-ink outline-none placeholder:text-ink-muted [@media(pointer:fine)]:text-sm"
            />
            <span className="text-xs font-medium text-ink-muted">{t("currencyShort")}</span>
          </label>
        </div>
        {showError && priceInvalid && (
          <p role="alert" className="mt-1.5 text-xs text-fall">
            {t("purchasePriceInvalid")}
          </p>
        )}

        {/* Med ett inköpspris: NÄR (idag förvalt) och vinsten mot värdet */}
        {paidOre != null && (
          <div className="mt-1 flex h-11 items-center justify-between gap-2.5">
            <div className="flex min-w-0 gap-3.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(["today", "yesterday", "week", "pick"] as const).map((c) => {
                const on = dateChoice === c;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={on}
                    onClick={() => (c === "pick" ? setPicker("date") : setDateChoice(c))}
                    className={cn("h-11 shrink-0 text-sm font-semibold transition-colors", on ? "text-ink" : "text-ink-muted")}
                  >
                    <span className={cn("whitespace-nowrap border-b-2 pb-1", on ? "border-holo-cyan" : "border-transparent")}>
                      {c === "pick" && on && picked
                        ? shortDate(picked, today, locale)
                        : t(c === "today" ? "dateToday" : c === "yesterday" ? "dateYesterday" : c === "week" ? "dateLastWeek" : "datePick")}
                    </span>
                  </button>
                );
              })}
            </div>
            {gain != null && gainText && (
              <span
                aria-label={`${t("vsPurchase")} ${gainText}`}
                className={cn("shrink-0 text-[13px] font-semibold tabular-nums", gain >= 0 ? "text-holo-cyan" : "text-ink-muted")}
              >
                {gainText}
              </span>
            )}
          </div>
        )}

      </BottomSheet>

      {/* ── Väljarna: ark som glider upp (samma BottomSheet, samma fart) ── */}
      <BottomSheet
        open={open && picker === "version"}
        title={t("version")}
        onClose={() => setPicker(null)}
        closeLabel={t("quickAddCancel")}
        centerTitle
        headerAction={{ label: t("done"), onClick: () => setPicker(null), tone: "accent" }}
        panelClassName={panel}
      >
        <div className="pb-8">
          {variantOptions.map((o, i) => {
            const on = (selected?.productId ?? null) === o.productId;
            const price = priceForCondition(o.conditionPrices, condition, o.headlinePrice).ore ?? o.headlinePrice;
            const holo = /reverse|holo|foil/i.test(o.label ?? "");
            return (
              <PickerRow
                key={o.productId}
                first={i === 0}
                on={on}
                onClick={() => {
                  setVariantId(o.productId);
                  setPicker(null);
                }}
                leading={
                  <span className="relative h-[53px] w-[38px] shrink-0 overflow-hidden rounded shadow-[0_4px_12px_rgba(0,0,0,0.5)]">
                    {imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="grid h-full w-full place-items-center bg-surface-overlay text-ink-faint">
                        <IconCards size={14} />
                      </span>
                    )}
                    {holo && (
                      <span
                        aria-hidden
                        className="absolute inset-0"
                        style={{
                          background:
                            "linear-gradient(125deg, rgba(167,139,250,0.35), rgba(45,212,191,0.25) 40%, rgba(244,114,182,0.3) 70%, rgba(255,255,255,0.1))",
                        }}
                      />
                    )}
                  </span>
                }
                label={o.label ?? tDetail("baseVersion")}
                right={formatPrice(price)}
              />
            );
          })}
        </div>
      </BottomSheet>

      <BottomSheet
        open={open && picker === "portfolio"}
        title={t("quickAddPortfolio")}
        onClose={() => setPicker(null)}
        closeLabel={t("quickAddCancel")}
        centerTitle
        headerAction={{ label: t("done"), onClick: () => setPicker(null), tone: "accent" }}
        panelClassName={panel}
      >
        <div className="pb-8">
          {portfolios.map((p, i) => (
            <PickerRow
              key={p.id}
              first={i === 0}
              on={shownPortfolio?.id === p.id}
              onClick={() => {
                setPortfolioId(p.id);
                setLastPortfolioId(p.id);
                setPicker(null);
              }}
              leading={
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-holo-cyan/15 text-holo-cyan">
                  <FolderGlyph />
                </span>
              }
              label={p.name}
              sub={t("portfolioCount", { count: p.itemCount })}
            />
          ))}
          <PickerRow
            first={portfolios.length === 0}
            on={false}
            radio={false}
            onClick={() => {
              setPicker(null);
              if (canCreate) setCreateOpen(true);
              else openPaywallOrNavigate(router, { source: "portfolio-limit" });
            }}
            leading={
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-holo-cyan">
                <IconPlus size={18} strokeWidth={2.6} />
              </span>
            }
            label={t("newPortfolio")}
            labelClassName="text-holo-cyan"
            sub={t("newPortfolioSub", { free: FREE_PORTFOLIO_LIMIT, pro: PRO_PORTFOLIO_LIMIT })}
          />
        </div>
      </BottomSheet>

      <BottomSheet
        open={open && picker === "date"}
        title={t("purchaseDateTitle")}
        onClose={() => setPicker(null)}
        closeLabel={t("quickAddCancel")}
        centerTitle
        headerAction={{ label: t("done"), onClick: () => setPicker(null), tone: "accent" }}
        panelClassName={panel}
      >
        <CalendarPicker
          locale={locale}
          today={today}
          earliest={release}
          releaseKnown={!!parseIsoDay(detail?.facts?.releaseDate)}
          value={picked}
          onPick={(d) => {
            setPicked(d);
            setDateChoice("pick");
          }}
        />
      </BottomSheet>

      <PortfolioCreateSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setPortfolios((prev) => [...prev, created]);
          setPortfolioId(created.id);
          setLastPortfolioId(created.id);
        }}
      />
    </>
  );
}

function shortDate(v: Ymd, today: Ymd, locale: string): string {
  const d = new Date(v.y, v.m, v.d);
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(v.y !== today.y ? { year: "numeric" } : {}),
  })
    .format(d)
    .replace(".", "");
}

/* ─────────────────────────── ordraden ─────────────────────────── */

/** Så brett tonas en rullande ordrad ut mot högerkanten. */
const FADE_PX = 28;

/**
 * Appens val-form: ord på rad med en tunn turkos linje under det valda. `spread` = alla ryms
 * och fördelas över bredden (skicken); annars rullar raden i sidled och tonar ut mot högerkanten
 * (bolag, betyg). Ett nytt val ger ett tick (`hapticGlide`), och det valda rullas in i raden.
 */
function WordRow<T extends string>({
  label,
  options,
  value,
  onPick,
  spread = false,
  gap = "gap-1",
}: {
  label: string;
  /** `name` = hela namnet (skärmläsare + hovring) när ordet är en förkortning. */
  options: readonly { value: T; label: string; name?: string }[];
  value: T;
  onPick: (v: T) => void;
  spread?: boolean;
  gap?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const count = options.length;

  // Byter bolaget så att betyget hoppar till "10", eller ligger valet utanför raden: rulla dit.
  useEffect(() => {
    const row = ref.current;
    const on = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!row || !on) return;
    const r = row.getBoundingClientRect();
    const o = on.getBoundingClientRect();
    if (o.left < r.left) row.scrollLeft -= r.left - o.left + 8;
    else if (o.right > r.right - FADE_PX) row.scrollLeft += o.right - (r.right - FADE_PX);
  }, [value, count]);

  const mask = spread ? undefined : `linear-gradient(90deg, #000 0, #000 calc(100% - ${FADE_PX}px), transparent 100%)`;
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      className="flex h-11 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={{ WebkitMaskImage: mask, maskImage: mask }}
    >
      <span className={cn("flex min-w-full shrink-0", gap, spread ? "justify-between" : "pr-7")}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={o.name}
              title={o.name}
              onClick={() => {
                if (on) return;
                hapticGlide();
                onPick(o.value);
              }}
              className={cn("h-11 min-w-7 shrink-0 text-[15px] font-semibold tabular-nums transition-colors", on ? "text-ink" : "text-ink-muted")}
            >
              <span className={cn("whitespace-nowrap border-b-2 pb-[5px]", on ? "border-holo-cyan" : "border-transparent")}>{o.label}</span>
            </button>
          );
        })}
      </span>
    </div>
  );
}

/* ───────────────────────────── chips ───────────────────────────── */

/** Litet glaschip som öppnar en väljare: värdet + en liten pil. `label` säger vad chipet väljer. */
function Chip({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-haspopup="dialog"
      className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3.5 text-sm font-semibold text-ink"
    >
      <span className="sr-only">{label}: </span>
      <span className="max-w-[11rem] truncate">{children}</span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-muted">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  );
}

/** − / + i antalspillret. `children` = ikonens bana. */
function StepButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-10 w-10 place-items-center rounded-full text-ink disabled:text-ink/30"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

function FolderGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2z" />
    </svg>
  );
}

/** En rad i ett väljar-ark: direkt på arket med hårlinje, ingen ruta i rutan (ägaren 2026-10-25). */
function PickerRow({
  first,
  on,
  onClick,
  leading,
  label,
  labelClassName,
  sub,
  right,
  radio = true,
}: {
  first: boolean;
  on: boolean;
  onClick: () => void;
  leading: ReactNode;
  label: string;
  labelClassName?: string;
  sub?: string;
  right?: string;
  radio?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      onClick={onClick}
      className={cn("flex h-[72px] w-full items-center gap-3 px-1 text-left", !first && "border-t border-white/[0.07]")}
    >
      {leading}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("truncate text-[17px]", on ? "font-bold" : "font-semibold", labelClassName ?? "text-ink")}>{label}</span>
        {sub && <span className="truncate text-[13px] text-ink-faint">{sub}</span>}
      </span>
      {right && (
        <span className={cn("shrink-0 text-[15px] font-semibold tabular-nums", on ? "text-ink" : "text-ink-muted")}>{right}</span>
      )}
      {radio && (
        <span
          className={cn(
            "grid h-6 w-6 shrink-0 place-items-center rounded-full",
            on ? "bg-holo-cyan text-surface" : "ring-[1.5px] ring-inset ring-surface-border"
          )}
        >
          {on && <IconCheck size={13} strokeWidth={3.4} />}
        </span>
      )}
    </button>
  );
}

/* ──────────────────────────── kalendern ──────────────────────────── */

/** Måndag först; framtida dagar och dagar före setets släpp går inte att välja. */
function CalendarPicker({
  locale,
  today,
  earliest,
  releaseKnown,
  value,
  onPick,
}: {
  locale: string;
  today: Ymd;
  earliest: Ymd;
  releaseKnown: boolean;
  value: Ymd | null;
  onPick: (d: Ymd) => void;
}) {
  const t = useTranslations("Product");
  const [view, setView] = useState<{ y: number; m: number }>(() => (value ? { y: value.y, m: value.m } : { y: today.y, m: today.m }));
  const vk = view.y * 12 + view.m;
  const canPrev = vk > earliest.y * 12 + earliest.m;
  const canNext = vk < today.y * 12 + today.m;
  const shiftView = (delta: number) => {
    const k = vk + delta;
    setView({ y: Math.floor(k / 12), m: k % 12 });
  };
  const monthTitle = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(new Date(view.y, view.m, 1));
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: "narrow" }).format(new Date(2024, 0, 1 + i)) // 2024-01-01 = måndag
  );
  const firstDow = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
  const daysIn = new Date(view.y, view.m + 1, 0).getDate();
  const longDate = (v: Ymd) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(new Date(v.y, v.m, v.d));

  return (
    <div className="pb-8">
      <div className="flex items-center justify-between pl-1.5">
        <span className="text-[17px] font-extrabold capitalize text-ink">{monthTitle}</span>
        <span className="flex gap-1">
          <button
            type="button"
            aria-label={t("prevMonth")}
            disabled={!canPrev}
            onClick={() => shiftView(-1)}
            className="grid h-10 w-10 place-items-center rounded-full text-ink disabled:text-surface-border"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <button
            type="button"
            aria-label={t("nextMonth")}
            disabled={!canNext}
            onClick={() => shiftView(1)}
            className="grid h-10 w-10 place-items-center rounded-full text-ink disabled:text-surface-border"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </span>
      </div>
      <div aria-hidden className="mt-1.5 grid grid-cols-7">
        {weekdays.map((w, i) => (
          <span key={i} className="text-center text-xs font-semibold uppercase text-ink-faint">
            {w}
          </span>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-y-0.5">
        {Array.from({ length: firstDow }, (_, i) => (
          <span key={`b${i}`} />
        ))}
        {Array.from({ length: daysIn }, (_, i) => {
          const d: Ymd = { y: view.y, m: view.m, d: i + 1 };
          const k = ymdKey(d);
          const off = k > ymdKey(today) || k < ymdKey(earliest);
          const sel = !!value && k === ymdKey(value);
          const isToday = k === ymdKey(today);
          return (
            <span key={i} className="flex justify-center">
              <button
                type="button"
                disabled={off}
                aria-pressed={sel}
                aria-label={longDate(d)}
                onClick={() => onPick(d)}
                className={cn(
                  "h-10 w-10 rounded-full text-base tabular-nums",
                  sel
                    ? "bg-holo-cyan font-extrabold text-surface"
                    : off
                      ? "text-surface-border"
                      : isToday
                        ? "font-extrabold text-holo-cyan ring-[1.5px] ring-inset ring-holo-cyan/60"
                        : "font-medium text-ink"
                )}
              >
                {i + 1}
              </button>
            </span>
          );
        })}
      </div>
      <div className="mt-2 border-t border-surface-border pl-1.5 pt-2.5">
        <p className="text-sm font-bold text-ink">{value ? t("boughtOn", { date: longDate(value) }) : t("pickPurchaseDay")}</p>
        {releaseKnown && <p className="text-xs text-ink-faint">{t("setReleased", { date: longDate(earliest) })}</p>}
      </div>
    </div>
  );
}
