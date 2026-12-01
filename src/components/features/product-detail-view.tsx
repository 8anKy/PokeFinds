"use client";

/* eslint-disable @next/next/no-img-element */
import type { PaywallCardPreview } from "@/lib/paywall";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { track } from "@/lib/track";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isCrawlerClient } from "@/lib/crawler-ua";
import type { ProductDetailData, ProductShellData } from "@/services/products";
import { SafeImage } from "@/components/ui/safe-image";
import { Skeleton } from "@/components/ui/skeleton";
import { PriceChange } from "@/components/ui/price-change";
import { BackCircle } from "@/components/ui/back-circle";
import { ProductPriceCard } from "@/components/features/product-price-card";
import { ProductCard, CATEGORY_LABELS } from "@/components/features/product-card";
import { ProductActions } from "@/components/features/product-actions";
import { ProductRestockHistory } from "@/components/features/restock-history";
import { CopyOnHoldTitle } from "@/components/features/copy-on-hold-title";
import { ProductFactsPanel } from "@/components/features/product-facts-panel";
import { ProductShareButton } from "@/components/features/product-share-button";
import { ReportProblem } from "@/components/features/report-problem";
import { traderaSearchUrlSpecific } from "@/lib/marketplace-urls";
import { getSharedSession } from "@/lib/client-session";
import { hasAuthHint } from "@/lib/auth-hint";
import { rememberViewed } from "@/lib/search-history";
import {
  LivePricingProvider,
  LivePricePanel,
  LiveOffersTable,
  LiveStatsFootnote,
} from "@/components/features/live-product-pricing";
import { IconCards } from "@/components/ui/icons";
import { GradedCarousel, type GradedSelection } from "./graded-carousel";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { ISSUER_LABELS, formatGrade } from "@/lib/graded-listing";

/** Sealed-kategorier (ej singel/gradat) — får alltid en Tradera-länk. */
const SEALED_CATEGORIES: string[] = [
  "BOOSTER_BOX",
  "BOOSTER_PACK",
  "ETB",
  "COLLECTION_BOX",
  "TIN",
  "BLISTER",
  "BUNDLE",
];

const LANGUAGE_KEYS = ["SV", "EN", "JP", "DE", "FR", "OTHER"];

/**
 * Skalet som HELT paket: samma form som `ProductDetailData`, med tomma pris-fält.
 * Gör att resten av vyn är EN kodväg — den vet inte om datat är skal eller live,
 * bara `pending` säger att prisdelarna ska visa skelett i stället för "–"/"inga".
 */
function shellToDetail(shell: ProductShellData): ProductDetailData {
  return {
    id: shell.id,
    slug: shell.slug,
    title: shell.title,
    category: shell.category,
    language: shell.language,
    description: shell.description,
    imageUrl: shell.imageUrl,
    watchCount: 0,
    updatedAt: shell.prices?.at ?? "",
    set: shell.set,
    facts: shell.facts ?? null,
    chartData: [],
    historyBySource: { cardmarket: [], cardtrader: [], tradera: [], traderaSold: [] },
    trendSource: "cardmarket",
    change7: null,
    change30: null,
    // Nattens snapshot (när skalet kom därifrån) ger priserna direkt i HTML:en.
    offerCount: shell.prices?.offers.length ?? 0,
    stats: shell.prices?.stats ?? {
      lowestPrice: null,
      lowestPriceStockStatus: null,
      highestPrice: null,
      avgPrice: null,
      offerCount: 0,
    },
    serializedOffers: shell.prices?.offers ?? [],
    affiliateRetailerIds: shell.prices?.affiliateRetailerIds ?? [],
    similar: [],
    variants: shell.variants.map((v) => ({ slug: v.slug, label: v.label, lowestPrice: null })),
    traderaListings: [],
    // Skal-läget vet inget om graderade affärer — tom, aldrig påhittad.
    gradedSales: { windowDays: 365, totalSales: 0, rows: [], asks: [], history: [] },
    gradedTeaser: [],
  };
}

/**
 * Hela produktsidans innehåll, delat av SSR-sidan (`/produkter/[slug]`) och
 * produkt-overlayn. Ren presentation. JSON-LD ligger kvar på SSR-sidan (SEO),
 * inte här.
 *
 * TVÅ INGÅNGAR (2026-08-29):
 *   · `data`  — hela paketet, redan hämtat (overlayn, via `/api/products/[slug]/detail`).
 *   · `shell` — SSR-sidans DB-fria skal (namn/bild/set). Vyn hämtar då SJÄLV
 *     samma detail-payload vid montering — utom för crawlers som kör JS
 *     (`isCrawlerClient`): de får skalet och "–" som pris, och Neon får sova.
 *     Skälet till hela uppdelningen står i produkter/[slug]/page.tsx.
 *
 * LAYOUTEN "HJÄLTE" (ägarbeslut 2026-09-05, design-canvasen "Scoutr Produktvy"):
 * på mobil är produktbilden en SCEN över hela bredden med en flytande bakåtcirkel,
 * och ett rundat ARK glider upp över den med titel → pris → knappar → graf →
 * en rad som leder till butikerna. Inget logotyphuvud, inga brödsmulor, ingen
 * "Tillbaka"-rad — de gav "webbsida", inte app. När scenen scrollat bort tar en
 * smal rad över (cirkel + namn + pris) så bakåt aldrig försvinner. Svep höger
 * stänger overlayn som förut. Desktop behåller brödsmulor + bild/graf i två
 * spalter (ingen cirkel — där finns webbens huvud).
 *
 * KORTVYN "KV-E10" (ägarbeslut 2026-12-01, canvasens `KortvyKryss`): samma hjälte och
 * ark, men under priset två lika breda pillar (glas "Bevaka", vit "Lägg till i samling"),
 * sedan — för kort — en svepbar rad BETYGSBRICKOR direkt över kurvan, och kurvans rubrik
 * på EN rad: namnet (eller betyget, med ett litet kryss tillbaka till ograderat) till
 * vänster och en pill med källorna till höger. Butikerna följer, sedan fotnoten med
 * högsta/snitt, Tradera-skenan och liknande produkter. Bred skärm: samma delar i de
 * två spalterna som förut; sajtens sidhuvud är orört.
 * ⛔ Ingen förklarande hjälptext, en accent (turkos = valt/på) plus kurvans tre
 *    källfärger, och EN vit knapp på sidan ("Lägg till i samling").
 *
 * `context`: "overlay" = scroll-behållaren är overlay-panelen (som redan ligger
 * under safe-arean → den fasta raden fästs vid 0); "page" = fönstret scrollar
 * → raden fästs under statusfältet. Overlayn har inget logotyphuvud sedan
 * 2026-09-05; SSR-sidan får sitt dolt på mobil via `SiteHeaderGate`.
 */
export function ProductDetailView({
  data: dataProp,
  shell,
  context = "page",
}: {
  data?: ProductDetailData;
  shell?: ProductShellData;
  context?: "overlay" | "page";
}) {
  const t = useTranslations("Detail");
  const tCat = useTranslations("Category");
  const tLang = useTranslations("Language");

  const slug = dataProp?.slug ?? shell?.slug ?? "";
  const [live, setLive] = useState<ProductDetailData | null>(dataProp ?? null);

  // Skal-läget: hämta prisdelen klient-sida. Ingen polling, EN hämtning per
  // montering — och ingen alls för crawlers (se lib/crawler-ua.ts).
  useEffect(() => {
    if (dataProp) {
      setLive(dataProp);
      return;
    }
    if (!shell) return;
    if (isCrawlerClient(typeof navigator === "undefined" ? undefined : navigator)) return;
    let alive = true;
    fetch(`/api/products/${shell.slug}/detail`)
      .then((r) => (r.ok ? (r.json() as Promise<ProductDetailData>) : null))
      .then((d) => {
        if (alive && d) setLive(d);
      })
      .catch(() => {
        /* skalet står kvar — "–" är sant tills vi vet bättre */
      });
    return () => {
      alive = false;
    };
  }, [dataProp, shell]);

  // PRO-GRINDEN FÖR GRADERAT (2026-09-17): payloaden bär inga graderade tal.
  // Planen läses klient-sida (sidan ISR-cachas); Pro hämtar talen ur den
  // plangrindade routen och de läggs in i `live`. Utloggad = inte Pro.
  const [isPro, setIsPro] = useState(false);
  useEffect(() => {
    if (!hasAuthHint()) return;
    void getSharedSession().then((s) => setIsPro(!!s?.user?.isPro));
  }, []);
  useEffect(() => {
    if (!isPro || !slug || !live) return;
    if (live.gradedSales.rows.length + live.gradedSales.asks.length > 0) return; // redan hämtat
    let alive = true;
    fetch(`/api/products/${slug}/graded`)
      .then((r) => (r.ok ? (r.json() as Promise<ProductDetailData["gradedSales"]>) : null))
      .then((g) => {
        if (alive && g) setLive((prev) => (prev && prev.slug === slug ? { ...prev, gradedSales: g } : prev));
      })
      .catch(() => {
        /* karusellen står låst/tom — aldrig ett påhittat pris */
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPro, slug, live?.slug]);

  // Engagemang: en produktvy per klientmontering (både SSR-sidan och overlayn
  // renderar den här komponenten → immunt mot ISR-cachen). Fire-and-forget.
  useEffect(() => {
    if (slug) track("product_view", slug);
  }, [slug]);

  // "Senast visade" i sökfältet (2026-10-25) — bara på enheten, se lib/search-history.ts.
  // Väntar på `live` så priset är produktsidans, inte skalets "–".
  useEffect(() => {
    if (!live || live.slug !== slug) return;
    rememberViewed({ slug: live.slug, title: live.title, imageUrl: live.imageUrl, price: live.stats.lowestPrice });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live?.slug]);

  // Den smala raden tar över när SCENEN (bilden) lämnat bild. IntersectionObserver
  // mot viewporten fungerar i båda kontexterna: overlay-panelen är fixed inset-0,
  // så "syns i viewporten" är samma sak som "syns i panelen".
  const stageRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setCollapsed(!entry.isIntersecting), {
      // Raden är 48 px hög — byt när scenens underkant gått in under den, inte
      // först när sista pixeln lämnat skärmen.
      rootMargin: "-48px 0px 0px 0px",
      threshold: 0,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [slug]);

  // Graderingskarusellen väljer vad grafen ritar: null = ograderad kurva (som
  // förut), annars (bolag, betyg) → eBay-begärt + Tradera-sålt för det betyget.
  const [gradedSel, setGradedSel] = useState<GradedSelection | null>(null);
  if (!dataProp && !shell) return null;
  const data: ProductDetailData = live ?? shellToDetail(shell!);
  const pending = live === null;
  // Prisdelarna (rubrikpris, butikslistan) är klara redan i HTML:en när skalet bar
  // snapshot-priser; grafen, delningen och faktapanelen väntar fortfarande på `live`.
  const pricePending = pending && !shell?.prices;

  const isSingle = data.category === "SINGLE_CARD";
  const paywallPreview: PaywallCardPreview = {
    kind: "card",
    imageUrl: data.imageUrl,
    name: data.title,
    setName: data.set?.name ?? null,
    priceOre: data.stats.lowestPrice,
    graded: isSingle,
    trend: data.chartData.slice(-90).map((p) => p.price),
  };
  const gradedHistory = gradedSel
    // `?? []`: detail-payloaden cachas ≤1 h — direkt efter en deploy saknar den
    // fältet, och ett klick på ett betyg får inte fälla sidan.
    ? (data.gradedSales.history ?? []).find(
        (h) => h.issuer === gradedSel.issuer && h.gradeTenths === gradedSel.gradeTenths
      ) ?? null
    : null;
  const gradedTitle = gradedSel
    ? `${ISSUER_LABELS[gradedSel.issuer] ?? gradedSel.issuer} ${formatGrade(gradedSel.gradeTenths)}`
    : null;
  const categoryLabel = data.category in CATEGORY_LABELS ? tCat(data.category) : tCat("OTHER");
  const languageLabel = LANGUAGE_KEYS.includes(data.language) ? tLang(data.language) : data.language;
  const traderaSearch = SEALED_CATEGORIES.includes(data.category)
    ? traderaSearchUrlSpecific(data.title, data.category)
    : null;

  // Språket står bara när det inte är engelska (japanska singlar) — "Engelska"
  // på varje engelsk produkt var ett ord som aldrig ändrade något.
  const metaLine = (
    <p className="text-xs text-ink-muted lg:text-sm">
      {data.set && (
        <>
          <Link href={`/produkter?set=${data.set.id}`} className="text-holo-cyan hover:underline">
            {data.set.name}
          </Link>
          <span className="mx-2 text-ink-faint" aria-hidden="true">·</span>
        </>
      )}
      {categoryLabel}
      {data.language !== "EN" && (
        <>
          <span className="mx-2 text-ink-faint" aria-hidden="true">·</span>
          {languageLabel}
        </>
      )}
    </p>
  );

  return (
    <LivePricingProvider
      slug={data.slug}
      initialOffers={data.serializedOffers}
      initialStats={data.stats}
      affiliateRetailerIds={data.affiliateRetailerIds}
      initialUpdatedAt={data.updatedAt}
    >
      {/* SMALA RADEN (mobil). Sticky med höjd 0 → tar ingen plats i flödet men
          fäster vid scroll-behållarens topp; själva raden ligger absolut under.
          Overlayn: panelen börjar redan under safe-arean → top-0. Sidan: fönstret
          scrollar → fäst under statusfältet, och måla remsan ovanför. */}
      <div
        className={cn(
          "sticky z-30 h-0 lg:hidden",
          context === "overlay" ? "top-0" : "top-[env(safe-area-inset-top)]"
        )}
        aria-hidden={!collapsed}
      >
        <div
          className={cn(
            "hairline-b flex h-12 items-center gap-3 bg-surface/90 px-2.5 backdrop-blur-md transition-[opacity,transform] duration-200 ease-out-soft motion-reduce:transition-none",
            context === "page" &&
              "before:absolute before:inset-x-0 before:bottom-full before:h-[env(safe-area-inset-top)] before:bg-surface before:content-['']",
            collapsed ? "opacity-100" : "pointer-events-none -translate-y-2 opacity-0"
          )}
        >
          <BackCircle fallback="/produkter" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold leading-tight text-ink">{data.title}</div>
            {data.set && <div className="truncate text-xs text-ink-muted">{data.set.name} · {categoryLabel}</div>}
          </div>
          {!pricePending && (
            <div className="shrink-0 text-right">
              <div data-price className="text-[15px] font-bold leading-tight text-ink">
                {formatPrice(data.stats.lowestPrice)}
              </div>
              {data.change7 != null && <PriceChange percent={data.change7} hideIcon className="text-xs" />}
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-7xl lg:px-6 lg:py-10">
        {/* Brödsmulor — BARA desktop. På mobil är scenen + cirkeln hela chrome:n. */}
        <nav aria-label={t("breadcrumbAria")} className="mb-4 hidden text-sm text-ink-muted lg:block">
          <Link href="/produkter" className="hover:text-ink">{t("products")}</Link>
          {data.set && (
            <>
              <span className="mx-2 text-ink-faint" aria-hidden="true">›</span>
              {/* Katalogen med set-filtret, inte set-sidan — ägarbeslut 2026-08-09:
                  från en produkt vill man tillbaka till listan man bläddrade i. */}
              <Link href={`/produkter?set=${data.set.id}`} className="hover:text-ink">
                {data.set.name}
              </Link>
            </>
          )}
          <span className="mx-2 text-ink-faint" aria-hidden="true">›</span>
          <span className="text-ink">{data.title}</span>
        </nav>

        <div className="lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start lg:gap-8">
          {/* VÄNSTERSPALTEN (desktop): bildbrunnen + faktapanelen. Spalten sträcks
              till högerspaltens höjd och panelen ligger ABSOLUT under brunnen
              (top = 450 px brunn + 16 px luft) — den är alltså ur flödet och kan
              aldrig göra gridraden högre. Underkanten hamnar därför alltid i
              linje med prishistorikkortet; får innehållet inte plats kapas det
              (se product-facts-panel.tsx). ⛔ `top` måste följa brunnen: 360 px
              spalt × 5/4 = 450. På mobil är omslaget osynligt: scenen ligger kvar
              som förut och arket glider upp över den. */}
          <div className="lg:relative lg:self-stretch">
          {/* SCENEN. Mobil: hela bredden, 300 px, svag glöd bakom lådan (enda
              stället ytan inte är rent svart — arkets kant måste läsas mot något).
              Desktop: bildbrunnen som förut. */}
          <div
            ref={stageRef}
            className="relative flex h-[300px] items-center justify-center pt-6 [background:radial-gradient(120%_90%_at_50%_45%,#15151a_0%,#000_72%)] lg:card-surface lg:aspect-[4/5] lg:h-auto lg:pt-0 lg:[background:#000]"
          >
            <SafeImage
              src={data.imageUrl}
              alt={data.title}
              /* Sidans STÖRSTA bild ovanför vecket = den webbläsaren mäter som
                 LCP. ⚠️ Flaggan är BARA en hämtningsordning — rutan är redan
                 reserverad av scenens fasta höjd, så inget flyttar sig en pixel.
                 ⛔ Sätt den inte på fler bilder här (varken Tradera-skenan eller
                 liknande produkter): det är just för att de väntar som den här
                 kommer först. */
              priority
              className="h-[232px] w-[232px] object-contain [filter:drop-shadow(0_20px_32px_rgba(0,0,0,.65))] lg:h-full lg:w-full lg:p-6 lg:[filter:none]"
              fallback={
                <div className="flex h-full w-full items-center justify-center">
                  <IconCards size={72} className="text-ink-faint" />
                </div>
              }
            />
            {/* Flytande bakåt — samma cirkel som resten av appen (ui/back-circle). */}
            <div className="absolute left-4 top-1.5 lg:hidden">
              <BackCircle fallback="/produkter" />
            </div>
            {/* Dela som story-bild — först när priset är hämtat (bilden visar det). */}
            {!pending && (
              <div className="absolute right-4 top-1.5 lg:right-3 lg:top-3">
                <ProductShareButton data={data} categoryLabel={categoryLabel} />
              </div>
            )}
          </div>
          {/* Inte förrän priset är hämtat: med skelettet är högerspalten kortare
              än brunnen och panelen hade blivit en kapad rubrik i en sekund. */}
          {!pending && (
            <ProductFactsPanel
              facts={data.facts}
              categoryLabel={categoryLabel}
              className="hidden lg:absolute lg:inset-x-0 lg:bottom-0 lg:top-[466px] lg:flex"
            />
          )}
          </div>

          {/* ARKET. Mobil: rundade övre hörn, hårlinje, glider 20 px upp över scenen. */}
          <div className="relative -mt-5 rounded-t-[24px] border-t border-surface-border bg-surface px-2.5 pt-5 shadow-[0_1px_0_0_rgba(255,255,255,.04)_inset] lg:mt-0 lg:rounded-none lg:border-0 lg:px-0 lg:pt-0 lg:shadow-none">
            <header>
              <CopyOnHoldTitle
                text={data.title}
                className="font-display text-[22px] font-bold leading-7 tracking-[-0.02em] text-ink lg:text-3xl lg:leading-tight xl:text-4xl"
              />
              <div className="mt-1 lg:mt-2">{metaLine}</div>
            </header>

            {/* Andra Cardmarket-versioner av samma kort (common ↔ special-variant) */}
            {data.variants.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink-muted">{t("otherVersions")}</span>
                {data.variants.map((v) => (
                  <Link
                    key={v.slug}
                    href={`/produkter/${v.slug}`} prefetch={false}
                    className="rounded-full border border-white/[0.12] bg-white/[0.08] px-3 py-1 text-ink transition-colors hover:bg-white/[0.12]"
                  >
                    {v.label ?? t("baseVersion")}
                    {!pending && v.lowestPrice != null && (
                      <span className="text-ink-muted"> · {formatPrice(v.lowestPrice)}</span>
                    )}
                  </Link>
                ))}
              </div>
            )}

            {/* Prisraden — ur detail-payloaden (overlay: redan hämtad; SSR-sida:
                hämtad vid montering, skelett tills dess). INGEN polling. */}
            <LivePricePanel
              priceChange7dPercent={data.change7}
              change30={data.change30}
              isSingle={isSingle}
              isJapanese={data.language === "JP"}
              pending={pricePending}
              trailing={<ReportProblem slug={data.slug} productTitle={data.title} compact />}
            />
            {/* "Rek. pris (EU)" — tillverkarens riktpris, bara sealed och bara när
                leverantören har ett trovärdigt europris (lib/eu-rrp.ts). En upplysning
                bredvid marknadspriset, aldrig en del av det. */}
            {!isSingle && !pricePending && data.euRrp && (
              <p className="mt-1.5 text-xs text-ink-muted" title={t("euRrpHint")}>
                {t("euRrp", {
                  eur: formatPrice(data.euRrp.eurCents, "EUR"),
                  sek: data.euRrp.ore != null ? formatPrice(Math.round(data.euRrp.ore / 100) * 100) : "–",
                })}
              </p>
            )}

            {/* Bevakarantalet ("4 samlare bevakar") är BORTTAGET ur arket (2026-09-05):
                en rad till mellan pris och knappar, och fyra är inget socialt bevis. */}
            <div className="mt-3 lg:mt-5">
              <ProductActions
                productId={data.id}
                slug={data.slug}
                title={data.title}
                gradeable={isSingle}
                imageUrl={data.imageUrl}
                // Tryckning + skick väljs redan i tilläggsarket (2026-10-23). Fälten är
                // valfria i payloaden: skal-läget och äldre cachade svar saknar dem.
                variantLabel={data.variantLabel ?? null}
                headlinePrice={pending ? null : data.stats.lowestPrice}
                conditionPrices={data.conditionPrices ?? null}
                variants={pending ? [] : data.variants}
              />
            </div>

            {/* BETYGSBRICKOR + PRISHISTORIK. Brickorna (bara kort, bara med data) ligger
                direkt över kurvan; kurvan ritar det valda betyget eller den ograderade
                historiken. Telefon: utan kortram. Bred skärm: i ett kort.
                ⛔ Ingen "hoppa till butikerna"-rad: butikerna följer direkt efter. */}
            <div className="mt-[22px] lg:mt-7 lg:card-surface lg:p-5">
              {pending ? (
                <Skeleton className="h-52 w-full" />
              ) : (
                <ErrorBoundary name="price-history">
                  <ErrorBoundary name="graded-carousel">
                    <GradedCarousel
                      graded={data.gradedSales}
                      teaser={data.gradedTeaser ?? []}
                      isPro={isPro}
                      selected={gradedSel}
                      onSelect={setGradedSel}
                      paywallPreview={paywallPreview}
                      className="mb-[22px]"
                    />
                  </ErrorBoundary>
                  {gradedSel && gradedTitle ? (
                    // GRADERAT LÄGE: egna serier (begärt + sålt för betyget), betyget som
                    // rubrik och ett kryss tillbaka. `key` monterar om kortet så källornas
                    // tillstånd inte ärvs mellan lägena.
                    <ProductPriceCard
                      key={`graded-${gradedSel.issuer}-${gradedSel.gradeTenths}`}
                      bySource={{
                        ebay: gradedHistory?.asks ?? [],
                        ebaySold: gradedHistory?.soldEbay ?? [],
                        traderaSold: gradedHistory?.sold ?? [],
                      }}
                      title={gradedTitle}
                      series={gradedHistory?.asks ?? []}
                      preferSources={["ebaySold", "traderaSold", "ebay"]}
                      onClear={() => setGradedSel(null)}
                      clearLabel={t("gradedBackToRaw")}
                      emptyText={t("historyNone")}
                    />
                  ) : (
                    /* ⛔ Rubriken namnger ingen källa — källorna namnger sig själva i
                       pillen bredvid och i arket "Visa i kurvan". */
                    <ProductPriceCard
                      key="raw"
                      bySource={data.historyBySource}
                      title={t("historyTitle")}
                      series={data.chartData}
                      paywallPreview={paywallPreview}
                    />
                  )}
                </ErrorBoundary>
              )}
            </div>
          </div>
        </div>

        <div className="px-2.5 lg:px-0">
          {/* Erbjudanden — detail-payloaden är cachad ≤1h (cachedRead), ingen polling.
              Lagerstatusen här kan därför släpa efter restock-historiken nedanför,
              som är admin-only och hämtas färsk on-demand. */}
          <LiveOffersTable pending={pricePending} slug={data.slug} traderaSearch={traderaSearch} />
          {/* Högsta/snitt — butikernas tal, därför under butikerna (KV-E10). */}
          {!pricePending && <LiveStatsFootnote className="mt-3" />}

          {/* Restock-historik — admin-only, hämtas on-demand (se restock-history.tsx) */}
          <ProductRestockHistory productId={data.id} />

          {/* Fler annonser på Tradera (#19) — samma produkt, andra säljare.
              Horisontell svep-skena; billigast först (svepet lagrar max 20).
              Klick räknas som list_click i engagemangs-spårningen. */}
          {data.traderaListings.length > 0 && (
            <section className="mt-10">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="font-display text-lg font-semibold tracking-[-0.01em] text-ink lg:text-xl">
                  {t("traderaListings")}
                </h2>
                <a
                  href={traderaSearchUrlSpecific(data.title, data.category)}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  onClick={() => track("list_click", data.slug)}
                  className="text-sm font-semibold text-ink/85 hover:text-ink"
                >
                  {t("traderaSeeAll")}
                </a>
              </div>
              {/* data-swipe-ignore: skenan äger sitt horisontella drag — utan den
                  tolkar overlayn ett höger-svep i skenan som "stäng" och man
                  kastas tillbaka till Utforska mitt i bläddrandet. */}
              <div
                data-swipe-ignore
                className="-mx-2.5 mt-3 flex snap-x gap-2.5 overflow-x-auto px-2.5 pb-2 [scrollbar-width:none] lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
              >
                {data.traderaListings.map((l) => (
                  <a
                    key={l.itemId}
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    onClick={() => track("list_click", data.slug)}
                    className="w-36 shrink-0 snap-start lg:w-44"
                  >
                    <div className="flex h-36 items-center justify-center overflow-hidden rounded-[14px] border border-surface-border bg-surface-overlay/40 lg:h-44">
                      {l.imageUrl ? (
                        <img
                          src={l.imageUrl}
                          alt={l.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : data.imageUrl ? (
                        <img
                          src={data.imageUrl}
                          alt={l.title}
                          loading="lazy"
                          className="h-full w-full object-contain p-2"
                        />
                      ) : (
                        <IconCards size={40} className="text-ink-faint" />
                      )}
                    </div>
                    <div className="pt-1.5">
                      <p className="line-clamp-2 text-xs leading-[1.3] text-ink-muted">{l.title}</p>
                      <p data-price className="mt-1 text-sm font-semibold tabular-nums text-ink">
                        {formatPrice(l.price)}
                      </p>
                    </div>
                  </a>
                ))}
              </div>
            </section>
          )}

          {/* Similar products */}
          {data.similar.length > 0 && (
            <section className="mt-10">
              <h2 className="font-display text-lg font-semibold tracking-[-0.01em] text-ink lg:text-xl">
                {t("similar")}
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3.5">
                {data.similar.map((p) => (
                  <ProductCard
                    key={p.slug}
                    product={{
                      id: p.id,
                      slug: p.slug,
                      title: p.title,
                      imageUrl: p.imageUrl,
                      category: p.category,
                      setId: p.setId,
                      setName: p.setName,
                      setTotalCards: p.setTotalCards,
                      cardName: p.cardName,
                      cardNumber: p.cardNumber,
                      cardRarity: p.cardRarity,
                      variantLabel: p.variantLabel,
                      lowestPrice: p.lowestPrice,
                      stockStatus: p.lowestPriceStockStatus,
                    }}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </LivePricingProvider>
  );
}
