"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { getSharedSession } from "@/lib/client-session";
import { useTranslations } from "next-intl";
import { hasAuthHint } from "@/lib/auth-hint";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { StockDot } from "@/components/ui/stock-dot";
import { PriceChange } from "@/components/ui/price-change";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { OfferClickButton } from "@/components/features/offer-click-button";
import { RetailerLogo } from "@/components/features/retailer-logo";
import { IconStore, IconChevronDown, IconGift } from "@/components/ui/icons";
import { hapticTick } from "@/lib/haptics";
import { isCardmarketJpSearchUrl, isDirectOfferUrl } from "@/lib/marketplace-urls";
import { headlineCandidates, lowestOfferSource, shownStockStatus } from "@/lib/offer-source";
import { pickSponsoredOffer } from "@/lib/sponsored-offer";

const CARD_SHOP_SWEDEN = "Cardshop Sweden";

/**
 * KORTVYNS UTSEENDE (KV-E10, ägarbeslut 2026-12-01) för butiksdelen.
 *
 * GLASPILLEN: "Till butik", "Visa alla butiker" och Tradera-sökningen är samma
 * platta — ljus hinna, hårlinje, vit text. ⛔ Aldrig vit fyllning och aldrig turkos:
 * sidan har EN vit knapp ("Lägg till i samling"), och turkos betyder valt/på.
 */
const GLASS_PILL =
  "rounded-full border border-white/[0.12] bg-white/[0.08] font-semibold text-ink transition-colors hover:bg-white/[0.12]";
/**
 * `OfferClickButton` äger klicket (loggning + ny flik) och sin egen knappstil. Höljet
 * klär om knappen till glaspillen utan att röra den komponenten; `:hover`-varianterna
 * behövs för att slå knappens egna hover-klasser.
 */
const OFFER_BUTTON_SKIN = [
  "[&_button]:h-10 [&_button]:rounded-full [&_button]:border-white/[0.12] [&_button]:bg-white/[0.08]",
  "[&_button]:px-3.5 [&_button]:text-sm [&_button]:font-semibold [&_button]:text-ink",
  "[&_button:hover]:border-white/[0.12] [&_button:hover]:bg-white/[0.12]",
].join(" ");
/** Annonskortets knapp: vit och fylld, så kortet har en tydlig väg till butiken. */
const AD_BUTTON_SKIN = [
  "[&_button]:h-11 [&_button]:rounded-full [&_button]:border-transparent [&_button]:bg-ink",
  "[&_button]:px-5 [&_button]:text-[15px] [&_button]:font-semibold [&_button]:text-surface",
  "[&_button:hover]:border-transparent [&_button:hover]:bg-ink/90",
].join(" ");
/** Butiksraden på telefon: hårlinje och 18 px hörn, ingen skugga. */
const STORE_CARD = "flex items-center justify-between gap-3 rounded-[18px] border border-surface-border p-3";
/** "Lägst"-märket: turkos text i en tunn turkos ram. */
const LOWEST_TAG =
  "shrink-0 rounded-[7px] border border-holo-cyan/50 px-1.5 py-px text-[11px] font-bold text-holo-cyan";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface LiveRetailer {
  id: string;
  name: string;
  logoUrl: string | null;
  websiteUrl: string;
  affiliateEnabled: boolean;
  /**
   * Butiken har en betald placering just nu (Retailer.sponsoredUntil i framtiden).
   * ⛔ Ger ETT märkt ark ovanför listan — sorteringen i listan rörs ALDRIG. Se
   * lib/sponsored-offer.ts för varför (villkor §8 + /om).
   */
  sponsored?: boolean;
}

export interface LiveOffer {
  id: string;
  /** öre — null = länk-offer utan känt pris (t.ex. auktioner/marknadsplats) */
  price: number | null;
  shippingPrice: number | null;
  stockStatus: string;
  url: string;
  retailerId: string;
  retailer: LiveRetailer;
}

export interface PriceStats {
  lowestPrice: number | null;
  lowestPriceStockStatus: string | null;
  highestPrice: number | null;
  avgPrice: number | null;
  offerCount: number;
}

interface OffersResponse {
  offers: LiveOffer[];
  stats: PriceStats;
  updatedAt: string;
}

// ─── Context ─────────────────────────────────────────────────────────────────

interface LivePricingState {
  offers: LiveOffer[];
  stats: PriceStats;
  updatedAt: string;
  flash: boolean;
  affiliateIds: Set<string>;
  refresh: () => void;
  /** Adminens "Ta bort": raden ryker lokalt, stats räknas om ur resten. */
  removeOffer: (offerId: string) => void;
}

const LivePricingContext = createContext<LivePricingState | null>(null);

function useLivePricing() {
  const ctx = useContext(LivePricingContext);
  if (!ctx) throw new Error("useLivePricing must be used within LivePricingProvider");
  return ctx;
}

/** Butiksraderna som visas — "Något fel?"-arket låter användaren peka ut en av dem. */
export function useLiveOffers(): LiveOffer[] {
  return useLivePricing().offers;
}

// ─── Provider ────────────────────────────────────────────────────────────────

export interface LivePricingProviderProps {
  slug: string;
  initialOffers: LiveOffer[];
  initialStats: PriceStats;
  affiliateRetailerIds: string[];
  initialUpdatedAt: string;
  children: ReactNode;
}

export function LivePricingProvider({
  slug,
  initialOffers,
  initialStats,
  affiliateRetailerIds,
  initialUpdatedAt,
  children,
}: LivePricingProviderProps) {
  const [offers, setOffers] = useState<LiveOffer[]>(initialOffers);
  const [stats, setStats] = useState<PriceStats>(initialStats);
  const [updatedAt, setUpdatedAt] = useState(initialUpdatedAt);
  const [flash, setFlash] = useState(false);
  const [affiliateIds, setAffiliateIds] = useState(
    () => new Set(affiliateRetailerIds)
  );
  const prevLowestRef = useRef(initialStats.lowestPrice);

  // SSR-sidan monterar med skalets tomma värden och får det riktiga paketet
  // strax efter (product-detail-view hämtar det) → följ propparna, annars
  // hade panelen stått kvar på "–" med live-datat i handen.
  useEffect(() => {
    setOffers(initialOffers);
    setStats(initialStats);
    setUpdatedAt(initialUpdatedAt);
    setAffiliateIds(new Set(affiliateRetailerIds));
    prevLowestRef.current = initialStats.lowestPrice;
  }, [initialOffers, initialStats, initialUpdatedAt, affiliateRetailerIds]);

  const fetchOffers = useCallback(async () => {
    try {
      const res = await fetch(`/api/products/${slug}/offers`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data: OffersResponse = await res.json();
      setOffers(data.offers);
      setStats(data.stats);
      setUpdatedAt(data.updatedAt);

      // Flash when price changes
      if (
        data.stats.lowestPrice !== null &&
        prevLowestRef.current !== null &&
        data.stats.lowestPrice !== prevLowestRef.current
      ) {
        setFlash(true);
        setTimeout(() => setFlash(false), 1500);
      }
      prevLowestRef.current = data.stats.lowestPrice;

      // Update affiliate set
      setAffiliateIds(
        new Set(
          data.offers
            .filter((o) => o.retailer.affiliateEnabled)
            .map((o) => o.retailerId)
        )
      );
    } catch {
      // Tyst — nästa poll försöker igen
    }
  }, [slug]);

  // Ingen egen hämtning här: datat kommer via propparna (overlayn har det redan;
  // SSR-sidan hämtar detail-payloaden EN gång vid montering i product-detail-view).

  // Adminens "Ta bort": raden tas bort ur det LOKALA tillståndet. En omhämtning
  // hade gett tillbaka raden — `/offers` är edge-cachad 60 s (+ SWR) och servade
  // svaret från FÖRE raderingen (sett 2026-09-11). Statsen räknas om med samma regel
  // som rutten: lägst i lager, annars lägst prissatt.
  const removeOffer = useCallback((offerId: string) => {
    setOffers((prev) => {
      const next = prev.filter((o) => o.id !== offerId);
      const priced = headlineCandidates(next).filter((o) => o.price !== null && o.price > 0);
      const inStock = priced.filter((o) => o.stockStatus === "IN_STOCK");
      const pool = inStock.length > 0 ? inStock : priced;
      const best = pool.length > 0 ? pool.reduce((a, b) => (b.price! < a.price! ? b : a)) : null;
      const prices = priced.map((o) => o.price!);
      setStats({
        lowestPrice: best?.price ?? null,
        lowestPriceStockStatus: best?.stockStatus ?? null,
        highestPrice: prices.length > 0 ? Math.max(...prices) : null,
        avgPrice: prices.length > 0 ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
        offerCount: next.length,
      });
      prevLowestRef.current = best?.price ?? null;
      return next;
    });
  }, []);

  return (
    <LivePricingContext.Provider
      value={{ offers, stats, updatedAt, flash, affiliateIds, refresh: fetchOffers, removeOffer }}
    >
      {children}
    </LivePricingContext.Provider>
  );
}

// ─── Price Panel (goes inside header grid) ───────────────────────────────────

export interface LivePricePanelProps {
  priceChange7dPercent: number | null;
  change30: number | null;
  /**
   * Singel → rubriken NAMNGER källan till det visade priset. Den stod tidigare
   * hårdkodad som "Lägsta pris · NM engelska (Cardmarket)" på varje singel, även
   * de tusentals där siffran kom från en Tradera-annons och ingen CM-länk fanns.
   */
  isSingle?: boolean;
  /** Japansk singel → "NM japanska", inte "NM engelska" (priset är CM:s JP-From). */
  isJapanese?: boolean;
  /** Skal-läge: priset är inte hämtat ännu → skelett i stället för "–". */
  pending?: boolean;
  /** Högerställt under lagerbrickan, på förändringsraden ("Något fel?", ägaren 2026-10-16). */
  trailing?: ReactNode;
}

export function LivePricePanel({
  priceChange7dPercent,
  change30,
  isSingle = false,
  isJapanese = false,
  pending = false,
  trailing,
}: LivePricePanelProps) {
  const t = useTranslations("Detail");
  const { stats, offers, flash } = useLivePricing();

  if (pending) {
    return (
      <div className="mt-5" aria-busy="true">
        <Skeleton className="h-3 w-32" />
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <Skeleton className="h-9 w-36" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
        <Skeleton className="mt-2 h-3 w-28" />
      </div>
    );
  }

  // NM-engelska-kvalificeringen hör till Cardmarkets From-pris och får bara stå
  // där priset faktiskt kommer därifrån. Okänd källa → neutral rubrik.
  // Källan står inte längre i parentes efter etiketten (ägaren 2026-12-01: "remove
  // the (cardmarket) that's above the price") — "NM engelska" SÄGS bara om
  // Cardmarkets pris, och butiksraden under namnger källan.
  //
  // Och den vinnande offern måste vara I LAGER: en slutsåld CM-offer bär en
  // UPPSKATTNING (prisjobben märker den så när `lowest_near_mint` saknas), och över
  // den siffran vore "Lägsta pris · NM engelska" ett påstående om en annons som inte
  // finns — samma sorts fel som taket 2026-07-27 gjorde med själva talet.
  const source = lowestOfferSource(offers, stats.lowestPrice);
  const priceLabel = !isSingle
    ? t("priceLabelDefault")
    : source?.name === "Cardmarket" && source.live
      ? t(isJapanese ? "priceLabelSingleJp" : "priceLabelSingle")
      : source && !source.live
        ? t("priceLabelEstimate", { source: source.name })
        : source
          ? t("priceLabelSingleSource", { source: source.name })
          : t("priceLabelDefault");

  // PRISBLOCKET i arket (2026-09-05, andra passet — "för trångt, för mycket text"):
  // TRE rader och inte fler. Etikett, priset med lagerbrickan på samma rad, och EN
  // förändring (veckan; 30 dagar bara när veckan saknas). Högsta/snitt flyttade
  // till en fotnot under grafen (`LiveStatsFootnote`), 30-dagarstalet syns i grafen.
  const change = priceChange7dPercent != null ? { pct: priceChange7dPercent, suffix: t("weekChangeSuffix") }
    : change30 != null ? { pct: change30, suffix: t("monthChangeSuffix") } : null;
  return (
    <div className="mt-5">
      <p className="text-[13px] text-ink-muted">{priceLabel}</p>
      <div className="mt-0.5 flex items-center justify-between gap-3">
        <p
          data-price
          className={cn(
            "min-w-0 font-display text-[32px] font-bold leading-[38px] tracking-[-0.02em] text-ink transition-colors duration-700 lg:text-4xl",
            flash && "text-rise"
          )}
        >
          {formatPrice(stats.lowestPrice)}
        </p>
        {/* Vann en Cardmarket-uppskattning är brickan "Uppskattat", aldrig "Slut" —
            se shownStockStatus. Källan är redan räknad för rubriken ovan. */}
        {source?.name === "Cardmarket" && !source.live ? (
          <StockDot stockStatus="ESTIMATE" />
        ) : (
          stats.lowestPriceStockStatus && <StockDot stockStatus={stats.lowestPriceStockStatus} />
        )}
      </div>
      {(change || trailing) && (
        <div className="mt-1 flex items-center justify-between gap-3">
          {change ? (
            <p className="flex items-center gap-1.5 text-xs text-ink-muted">
              <PriceChange percent={change.pct} hideIcon accent className="text-xs" />
              {change.suffix}
            </p>
          ) : (
            <span />
          )}
          {trailing}
        </div>
      )}
    </div>
  );
}

/**
 * Högsta/snitt som en dämpad fotnot — bara vid ≥ 2 prissatta offers (med EN blir
 * alla tre tal samma). Står UNDER butikslistan sedan KV-E10 (2026-12-01): talen är
 * butikernas, och under kurvan står nu perioden och legenden.
 */
export function LiveStatsFootnote({ className }: { className?: string }) {
  const t = useTranslations("Detail");
  const { stats } = useLivePricing();
  if (stats.offerCount < 2) return null;
  return (
    <p className={cn("text-[13px] text-ink-muted", className)}>
      {t("highestNow")} <span data-price className="tabular-nums">{formatPrice(stats.highestPrice)}</span>
      <span className="mx-1.5" aria-hidden="true">·</span>
      {t("avgPrice")} <span data-price className="tabular-nums">{formatPrice(stats.avgPrice)}</span>
    </p>
  );
}

// ─── Offers Table (goes full-width below grid) ──────────────────────────────

/**
 * Hur många butiker som visas innan "Visa alla".
 *
 * Listan var oavkortad, och med Wave 4 säljer 30+ butiker samma låda — en produktsida
 * blev då en skärmhög tabell där prishistoriken hamnade långt under vikningen. Samma
 * avvägning som skannerns alternativlista redan gör: gallra för VISNING, aldrig för
 * urval. Alla erbjudanden finns kvar, de ligger bara ett tryck bort.
 *
 * Fem, inte tre: de billigaste är hela poängen med sidan, och tre rader räcker inte
 * för att se om det finns en prisspridning värd att bläddra i.
 */
const VISIBLE_OFFERS = 5;

/**
 * Radens uppenbarelse-animation. Extra rader monteras först vid utfällning, så varje
 * rad kan tona in för sig med en liten stegring — det läser som att listan VÄXER, i
 * stället för att hoppa.
 *
 * ⛔ Stegringen kapas vid MAX_STAGGER_STEPS. Med 30 butiker och 40 ms per rad hade
 *    sista raden dröjt över en sekund, och en "animation" som användaren hinner vänta
 *    på är en fördröjning.
 * ⛔ Grid-tricket (0fr→1fr) som resten av appen använder för höjdsvep går INTE här:
 *    desktop-listan är en riktig <table>, och ett <tr> tål ingen wrapper-div utan att
 *    kolumnjusteringen faller isär. Radvis intoning fungerar i BÅDA layouterna, alltså
 *    en implementation i stället för två som kan glida isär.
 */
const MAX_STAGGER_STEPS = 6;
function revealStyle(index: number): React.CSSProperties {
  return { animationDelay: `${Math.min(index, MAX_STAGGER_STEPS) * 40}ms` };
}
const REVEAL_CLASS = "animate-fade-in-up motion-reduce:animate-none";

export interface LiveOffersTableProps {
  slug: string;
  /** Reserv-länk "Sök på Tradera" (sealed utan direkt Tradera-annons). */
  traderaSearch?: string | null;
  /** Skal-läge: offers inte hämtade ännu → skelettrader, inte "inga erbjudanden". */
  pending?: boolean;
}

export function LiveOffersTable({ slug, traderaSearch, pending = false }: LiveOffersTableProps) {
  const t = useTranslations("Detail");
  const { offers, affiliateIds, removeOffer } = useLivePricing();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  /** Höljet runt de extra butikerna i telefonens lista. */
  const extraRef = useRef<HTMLDivElement>(null);
  const foldingRef = useRef(false);

  /**
   * "VISA FÄRRE" VIKER IHOP LISTAN (ägaren 2026-12-02 valde "Fold up smoothly" efter två förkastade
   * varianter: ett hopp ned till Liknande produkter + lång rullning tillbaka, och ett tvärt klipp utan rörelse).
   * De extra butikerna tonar ut medan höljet krymper på 0,4 s i arkens kurva. Står de första butikerna kvar på
   * skärmen glider knappen upp under dem; har man rullat förbi dem står knappen still och butikerna glider ned
   * ovanifrån. Det som ligger ovanför skärmen tas bort först, osynligt (rulläget följer med), så rörelsen
   * aldrig blir längre än en skärm. Bred skärm (tabellen) och minskad rörelse: klippet med knappen kvar.
   */
  const foldStores = (button: HTMLElement) => {
    if (foldingRef.current) return;
    const wrap = extraRef.current;
    const inner = wrap?.firstElementChild as HTMLElement | null;
    let scroller: HTMLElement | null = button.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    const getScroll = () => (scroller ? scroller.scrollTop : window.scrollY);
    const setScroll = (y: number) => (scroller ? (scroller.scrollTop = y) : window.scrollTo(0, y));
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!wrap || !inner || wrap.offsetParent === null || reduce) {
      const before = button.getBoundingClientRect().top;
      flushSync(() => setExpanded(false));
      setScroll(getScroll() + button.getBoundingClientRect().top - before);
      return;
    }
    foldingRef.current = true;
    const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const viewBottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
    const r = wrap.getBoundingClientRect();
    const visTop = Math.max(r.top, viewTop);
    const removed = visTop - r.top;
    // Det som ligger under skärmen klipps bort direkt (osynligt) — rörelsen blir aldrig längre än en skärm.
    const visible = Math.max(0, Math.min(r.bottom, viewBottom) - visTop);
    const far = removed > 0;
    const anchorEl = scroller ?? document.documentElement;
    const prevAnchor = anchorEl.style.overflowAnchor;
    anchorEl.style.overflowAnchor = "none";
    wrap.style.overflow = "hidden";
    wrap.style.height = `${visible}px`;
    if (far) {
      // Bara den synliga delen kvar: innehållet ankras i nederkant och rulläget flyttas lika mycket.
      wrap.style.display = "flex";
      wrap.style.flexDirection = "column";
      wrap.style.justifyContent = "flex-end";
      inner.style.flexShrink = "0";
      setScroll(getScroll() - removed);
    }
    inner.style.transition = "opacity 0.25s ease-out";
    inner.style.opacity = "0";
    const s0 = getScroll();
    const start = performance.now();
    const DURATION = 400;
    // Nära kurvan cubic-bezier(.22,1,.36,1) som arken glider i.
    const ease = (t: number) => 1 - Math.pow(1 - t, 4);
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / DURATION);
      const e = ease(p);
      wrap.style.height = `${visible * (1 - e)}px`;
      if (far) setScroll(s0 - visible * e);
      if (p < 1) {
        requestAnimationFrame(step);
        return;
      }
      flushSync(() => setExpanded(false));
      anchorEl.style.overflowAnchor = prevAnchor;
      foldingRef.current = false;
    };
    requestAnimationFrame(step);
  };
  // Admin-status: produktsidan ISR-cachas → ingen server-`auth()`. Hämtar bara
  // sessionen on-demand om fo_auth-cookien finns (= inloggad), så utloggade
  // besökare aldrig anropar /api/auth/session. "Ta bort" visas bara för admins.
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (!hasAuthHint()) return;
    void getSharedSession().then((s) => {
      const role = s?.user?.role;
      setIsAdmin(role === "ADMIN" || role === "SUPERADMIN");
    });
  }, []);

  async function deleteOffer(offerId: string) {
    if (!confirm(t("confirmRemoveOffer"))) return;
    setDeletingId(offerId);
    try {
      const res = await fetch(`/api/admin/offers/${offerId}`, { method: "DELETE" });
      if (res.ok) removeOffer(offerId);
      else alert(t("removeOfferFailed"));
    } finally {
      setDeletingId(null);
    }
  }

  // JP-singlarnas Cardmarket-rad är en SÖKlänk (det enda tillåtna undantaget, se
  // isDirectOfferUrl) — knappen får inte lova "Till butik".
  const offerLabel = (url: string) => (isCardmarketJpSearchUrl(url) ? t("searchOnCardmarket") : undefined);

  // Visa alla offers med direkt produktlänk (sök-/bläddringslänkar filtreras
  // redan bort på servern; detta är en defensiv extra gallring). Pris kan
  // saknas (t.ex. helt nya kort utan marknadsdata) — då visas länken ändå med
  // "–" som pris. Det som går att KÖPA överst (i lager, billigast först), sedan
  // slutsålda i prisordning — förut sorterades slutsålda in mellan lagerförda
  // på pris, så en 429 kr "Slut" låg över en 445 kr "I lager" (Android-QA 09-01).
  const stockRank = (o: LiveOffer) => (o.stockStatus === "IN_STOCK" ? 0 : 1);
  const directOffers = offers
    .filter((o) => isDirectOfferUrl(o.url))
    .sort((a, b) => {
      const byStock = stockRank(a) - stockRank(b);
      if (byStock !== 0) return byStock;
      if (a.price == null && b.price == null) return 0;
      if (a.price == null) return 1;
      if (b.price == null) return -1;
      return a.price - b.price;
    });

  // Tradera-reserv: visa "Sök på Tradera" när produkten saknar en direkt
  // Tradera-annons (gäller sealed) så att det alltid finns en väg till Tradera.
  const showTraderaSearch =
    !!traderaSearch && !directOffers.some((o) => o.retailer.name === "Tradera");

  // Utfällningen sitter på LISTAN, inte på varje layout — mobilkorten och
  // desktoptabellen visar samma butiker, annars hade knappen ljugit på en av dem.
  const canExpand = directOffers.length > VISIBLE_OFFERS;
  const shownOffers = canExpand && !expanded ? directOffers.slice(0, VISIBLE_OFFERS) : directOffers;
  const hiddenCount = directOffers.length - VISIBLE_OFFERS;

  // "Lägst"-taggen sitter på första raden BARA när den är köpbar med känt pris —
  // listan sorterar in slutsålda under de lagerförda, så en slutsåld etta hade
  // fått taggen på ett pris ingen kan betala.
  const bestOfferId =
    directOffers[0]?.stockStatus === "IN_STOCK" && directOffers[0].price != null ? directOffers[0].id : null;

  // ANNONSARKET. ⛔ Ligger UTANFÖR listan och rör den inte: `directOffers` sorteras
  // precis som förut och den sponsrade butiken ligger kvar på sin naturliga prisplats
  // där också. Det är inte slarv utan själva löftet i villkor §8 och /om ("Så rankar
  // vi") — sponsrade placeringar ska vara märkta, åtskilda och aldrig påverka
  // rangordningen. Sorterar man in raden i listan i stället måste båda legaltexterna
  // skrivas om i BÅDA språken först. Se lib/sponsored-offer.ts.
  const sponsoredOffer = pickSponsoredOffer(directOffers);

  /** En butiksrad i telefonens lista. */
  const renderMobileRow = (offer: LiveOffer, i: number) => (
      <div
        key={offer.id}
        style={i >= VISIBLE_OFFERS ? revealStyle(i - VISIBLE_OFFERS) : undefined}
        className={cn(STORE_CARD, i >= VISIBLE_OFFERS && REVEAL_CLASS)}
      >
        <div className="flex min-w-0 items-center gap-3">
          <RetailerLogo name={offer.retailer.name} logoUrl={offer.retailer.logoUrl} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-semibold leading-5">
              <span className="truncate">{offer.retailer.name}</span>
              {offer.id === bestOfferId && <span className={LOWEST_TAG}>{t("lowestTag")}</span>}
              {affiliateIds.has(offer.retailerId) && <Badge>{t("adLink")}</Badge>}
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span data-price className="font-bold tabular-nums">
                {offer.price != null ? formatPrice(offer.price) : "–"}
              </span>
              <OfferStockBadge offer={offer} />
            </div>
            {offer.retailer.name === CARD_SHOP_SWEDEN && (
              <p className="mt-1 text-xs text-ink-muted">{t("cardshopProOffer")}</p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span className={OFFER_BUTTON_SKIN}>
            <OfferClickButton slug={slug} offerId={offer.id} fallbackUrl={offer.url} label={offerLabel(offer.url)} />
          </span>
          {isAdmin && (
            <button
              type="button"
              onClick={() => deleteOffer(offer.id)}
              disabled={deletingId === offer.id}
              className="rounded-md border border-fall/40 px-2 py-1 text-xs font-medium text-fall transition-colors hover:bg-fall/10 disabled:opacity-50"
              title="Ta bort felmatchat erbjudande (admin)"
            >
              {deletingId === offer.id ? t("removingOffer") : t("removeOffer")}
            </button>
          )}
        </div>
      </div>
  );

  return (
    <>
      <section className="mt-[30px] lg:mt-10">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg font-semibold tracking-[-0.01em] text-ink lg:text-xl">
            {t("storePrices")}
          </h2>
          {!pending && directOffers.length > 0 && (
            <span className="text-[13px] text-ink-muted">
              {t("storesTeaser", { count: directOffers.length, inStock: directOffers.filter((o) => o.stockStatus === "IN_STOCK").length })} · {t("storesSorted")}
            </span>
          )}
        </div>
        {pending ? (
          <div className="mt-4 space-y-3" aria-busy="true">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[70px] w-full rounded-[18px]" />
            ))}
          </div>
        ) : directOffers.length === 0 ? (
          <EmptyState
            className="mt-4"
            icon={<IconStore size={32} />}
            title={t("noOffers")}
            description={t("noOffersDesc")}
          />
        ) : (
          <div className="mt-3">
            {sponsoredOffer && (
              <div className="mb-4">
                {/* ANNONSKORTET: eget kort med svag turkos ton, större logga och pris,
                    förmånen som en egen rad och en vit knapp — skiljer sig från listan
                    utan att låna dess "Lägst"-märke. */}
                <div className="rounded-[20px] border border-holo-cyan/25 bg-gradient-to-br from-holo-cyan/[0.09] via-holo-cyan/[0.03] to-transparent p-3.5">
                  <div className="flex items-center gap-3">
                    <RetailerLogo
                      name={sponsoredOffer.retailer.name}
                      logoUrl={sponsoredOffer.retailer.logoUrl}
                      size={52}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-semibold leading-5">{sponsoredOffer.retailer.name}</span>
                        {/* MÄRKNINGEN. Marknadsföringslagens reklamidentifiering och vårt
                            eget löfte kräver att den syns direkt vid raden — aldrig bara
                            i en fotnot, aldrig bortmixad i en hovertext. */}
                        <span className="shrink-0 rounded-full border border-white/[0.14] px-2 py-px text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                          {t("sponsoredTag")}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2.5">
                        <span data-price className="text-xl font-bold tabular-nums tracking-[-0.01em]">
                          {sponsoredOffer.price != null ? formatPrice(sponsoredOffer.price) : "–"}
                        </span>
                        <OfferStockBadge offer={sponsoredOffer} />
                      </div>
                    </div>
                    <div className={cn("hidden shrink-0 sm:block", AD_BUTTON_SKIN)}>
                      <OfferClickButton
                        slug={slug}
                        offerId={sponsoredOffer.id}
                        fallbackUrl={sponsoredOffer.url}
                        label={offerLabel(sponsoredOffer.url)}
                        placement="ad"
                      />
                    </div>
                  </div>
                  {sponsoredOffer.retailer.name === CARD_SHOP_SWEDEN && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl bg-holo-cyan/[0.08] px-3 py-2 text-[13px] leading-[18px] text-ink/90">
                      <IconGift size={16} className="shrink-0 text-holo-cyan" />
                      <span>{t("cardshopProOffer")}</span>
                    </div>
                  )}
                  <div className={cn("mt-3 sm:hidden [&_button]:w-full", AD_BUTTON_SKIN)}>
                    <OfferClickButton
                      slug={slug}
                      offerId={sponsoredOffer.id}
                      fallbackUrl={sponsoredOffer.url}
                      label={offerLabel(sponsoredOffer.url)}
                      placement="ad"
                    />
                  </div>
                </div>
                {/* ⛔ INGEN FÖRKLARANDE MENING HÄR. Reklamidentifieringen (MFL §9) och
                    löftet i villkor §8 bärs av TAGGEN + det avskilda läget — en brödtext
                    som förklarar vår egen policy tillför inget för läsaren och väcker
                    hellre tvivlet den skulle stilla. Ägarbeslut 2026-09-08. */}
                <div className="mt-4 h-px bg-surface-border" />
              </div>
            )}
            {directOffers.length > 0 && (
              <>
                {/* Mobil: staplade kort (tabellen ryms inte utan sidoscroll).
                    Butiksraden: kvadratisk 44 px-logga, namn + "Lägst"-märke,
                    pris + lagerbricka, glaspillen "Till butik" till höger. Den
                    billigaste raden bär märket, inte en egen färgad ram (KV-E10). */}
                <div className="space-y-2 sm:hidden">
                  {directOffers.slice(0, VISIBLE_OFFERS).map(renderMobileRow)}
                  {/* De extra butikerna i ett eget hölje: "Visa färre" viker ihop det (foldStores). */}
                  {canExpand && expanded && (
                    <div ref={extraRef} className="!mt-0">
                      <div className="space-y-2 pt-2">
                        {directOffers.slice(VISIBLE_OFFERS).map((offer, k) => renderMobileRow(offer, k + VISIBLE_OFFERS))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Desktop: tabell */}
                <div className="hidden sm:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>{t("thStore")}</TH>
                        <TH>{t("thPrice")}</TH>
                        <TH>{t("thStock")}</TH>
                        <TH className="text-right">{t("thLink")}</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {shownOffers.map((offer, i) => (
                        <TR
                          key={offer.id}
                          style={i >= VISIBLE_OFFERS ? revealStyle(i - VISIBLE_OFFERS) : undefined}
                          className={i >= VISIBLE_OFFERS ? REVEAL_CLASS : undefined}
                        >
                          <TD>
                            <div className="flex items-center gap-2.5">
                              <RetailerLogo name={offer.retailer.name} logoUrl={offer.retailer.logoUrl} size={32} className="rounded-lg" />
                              <div>
                                <span className="inline-flex flex-wrap items-center gap-2">
                                  <span className="font-medium">{offer.retailer.name}</span>
                                  {offer.id === bestOfferId && <span className={LOWEST_TAG}>{t("lowestTag")}</span>}
                                  {affiliateIds.has(offer.retailerId) && <Badge>{t("adLink")}</Badge>}
                                </span>
                                {offer.retailer.name === CARD_SHOP_SWEDEN && (
                                  <p className="mt-0.5 text-xs text-ink-muted">{t("cardshopProOffer")}</p>
                                )}
                              </div>
                            </div>
                          </TD>
                          <TD className="font-semibold tabular-nums">
                            {offer.price != null ? formatPrice(offer.price) : "–"}
                          </TD>
                          <TD>
                            <OfferStockBadge offer={offer} />
                          </TD>
                          <TD className="text-right">
                            <div className="inline-flex items-center gap-2">
                              <span className={OFFER_BUTTON_SKIN}>
                                <OfferClickButton
                                  slug={slug}
                                  offerId={offer.id}
                                  fallbackUrl={offer.url}
                                  label={offerLabel(offer.url)}
                                />
                              </span>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => deleteOffer(offer.id)}
                                  disabled={deletingId === offer.id}
                                  className="rounded-md border border-fall/40 px-2 py-1 text-xs font-medium text-fall transition-colors hover:bg-fall/10 disabled:opacity-50"
                                  title="Ta bort felmatchat erbjudande (admin)"
                                >
                                  {deletingId === offer.id ? t("removingOffer") : t("removeOffer")}
                                </button>
                              )}
                            </div>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>

                {canExpand && (
                  <button
                    type="button"
                    onClick={(e) => {
                      // Haptik: gesten saknar egen kvittens på mobil — raderna tonar in
                      // först efter animationens första bildruta.
                      hapticTick();
                      if (expanded) foldStores(e.currentTarget);
                      else setExpanded(true);
                    }}
                    aria-expanded={expanded}
                    className={cn(GLASS_PILL, "mt-2 inline-flex h-12 w-full items-center justify-center gap-2 px-5 text-[15px] sm:mt-4 sm:w-auto")}
                  >
                    {expanded ? t("showFewerStores") : t("showAllStores", { count: hiddenCount })}
                    <IconChevronDown
                      size={16}
                      className={cn(
                        "transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                        expanded && "rotate-180"
                      )}
                    />
                  </button>
                )}
              </>
            )}

            {/* ERSÄTTNINGSUPPLYSNING. Visas BARA när minst en synlig länk faktiskt är
                affiliate-märkt (`affiliateIds`). ⛔ Får ALDRIG visas ovillkorligt: i dag
                är affiliate inte aktivt (ägarbeslut 2026-08-08), och en stående
                "vi kan få ersättning" motsäger då direkt villkoren §8 och /om, som lovar
                motsatsen. Grinden gör upplysningen sann i båda lägena. */}
            {affiliateIds.size > 0 && (
              <p className="mt-4 text-xs leading-relaxed text-ink-faint">
                {t("affiliateDisclosure")}
              </p>
            )}
          </div>
        )}
        {showTraderaSearch && (
          <a
            href={traderaSearch!}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={cn(GLASS_PILL, "mt-4 inline-flex h-11 items-center gap-2 px-4 text-sm")}
          >
            <IconStore size={16} /> {t("traderaSearchLink")}
          </a>
        )}
      </section>
    </>
  );
}

/** Butiksradens bricka. Cardmarket utan levande annons = "Uppskattat" (eller ingen bricka
 *  utan pris) — aldrig "Slut", se shownStockStatus i lib/offer-source.ts. */
function OfferStockBadge({ offer }: { offer: LiveOffer }) {
  const status = shownStockStatus(offer);
  return status ? <StockDot stockStatus={status} /> : null;
}
