import type { Metadata } from "next";
import { localeUrl, swedishCanonical } from "@/lib/canonical";
import { getLocale, getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { notFound, permanentRedirect } from "next/navigation";
import { setPath } from "@/lib/set-slug";
import { prisma } from "@/lib/db";
import { headlineCandidates } from "@/lib/offer-source";
import { NOT_HIDDEN } from "@/lib/product-visibility";
import { EmptyState } from "@/components/ui/empty-state";
import { SetProductGrid } from "@/components/features/set-product-grid";
import { SetHero } from "@/components/features/set-hero";
import { getSetSummary } from "@/services/sets-gallery";
import { SetComposition } from "@/components/features/set-composition";
import { computeSetComposition, type CompositionCard } from "@/lib/set-composition";
import { SetWatchButton } from "@/components/features/set-watch-button";
import { isSealedCategory } from "@/lib/product-category";
import { IconPackage } from "@/components/ui/icons";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { guideForSet } from "@/content/guides";
import { shownStockStatus } from "@/lib/offer-source";

// Set-data ändras ~en gång/dygn → cacha per set (ISR). Sparar Vercel CPU + Neon.
export const revalidate = 3600;

// Tom lista → inget prerenderas vid build; varje set genereras on-demand vid
// första besök och cachas sedan (ISR). KRÄVS för cache: utan generateStaticParams
// renderas dynamiska segment dynamiskt per request (no-store) trots `revalidate`.
export async function generateStaticParams() {
  return [];
}

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

// ⛔ `select` på `products`, inte `include` (2026-08-05): ett set kan ha hundratals
// produkter, och `include` hämtade HELA produktraden — `description` (fritext),
// `normalizedTitle`, `gtin*`, alla räknare och tidsstämplar. Rutnätet nedan använder
// exakt sex fält. Lägg till fält här när mappningen behöver dem (tsc fångar det,
// eftersom hela konsumtionen sker i den här filen).
// Parametern är slugen (`30th-celebration`) ELLER det gamla id:t — båda hittar setet,
// och id-adressen 308:as till slugen i sidan nedan (gamla länkar i Discord/Google lever).
const setWhere = (param: string) => ({ OR: [{ slug: param }, { id: param }] });

async function getSet(param: string) {
  return prisma.cardSet.findFirst({
    where: setWhere(param),
    include: {
      products: {
        // Dolda produkter (hiddenAt) syns ingen annanstans i katalogen — inte här heller.
        where: NOT_HIDDEN,
        select: {
          id: true,
          slug: true,
          title: true,
          imageUrl: true,
          category: true,
          variantLabel: true,
          // cardId behövs av "visa bara saknade" i rutnätet — `ownedCardIds`
          // från /api/sets/[id]/completion är KORT-id:n, inte produkt-id:n.
          cardId: true,
          card: { select: { name: true, number: true, rarity: true } },
          offers: { select: { price: true, stockStatus: true, url: true } },
        },
        orderBy: { viewCount: "desc" },
      },
      _count: { select: { cards: true } },
    },
  });
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const t = await getTranslations({ locale: params.locale, namespace: "Sets" });
  const set = await prisma.cardSet.findFirst({
    where: setWhere(params.id),
    select: { id: true, slug: true, name: true, series: true },
  });
  if (!set) return { title: t("notFound") };
  return {
    // Bara `set.name` gav en flik och en SERP-rad som lyder "Surging Sparks | Scoutr"
    // — ett setnamn utan ett ord om att sidan visar PRISER och kort. Den som söker
    // "surging sparks pris" har ingen anledning att klicka på ett bart namn.
    title: t("detailTitle", { name: set.name }),
    description: t("detailDescription", { name: set.name, series: set.series }),
    // Svensk kanonisk även under /en/ — se swedishCanonical() i lib/canonical.ts.
    alternates: swedishCanonical(setPath(set)),
  };
}

export default async function SetPage(props: PageProps) {
  const params = await props.params;
  setRequestLocale(params.locale);
  const t = await getTranslations("Sets");
  const locale = await getLocale();
  const set = await getSet(params.id);
  if (!set) notFound();
  // Gammal id-adress ⇒ permanent omdirigering till den läsbara (en URL per set).
  if (set.slug && params.id !== set.slug) {
    permanentRedirect(`${params.locale === "sv" ? "" : `/${params.locale}`}${setPath(set)}`);
  }
  const tGuides = await getTranslations("Guides");
  // DB-fri: guiderna är en incheckad fil. Länken är setsidans väg IN i guiden och
  // guidens starkaste interna länk (en sida med riktig brödtext om setet).
  const guide = guideForSet(set.id);
  // Rubrikkortets tal (setvärde, nämnare, era) — samma cachade läsning som Utforska.
  const summary = await getSetSummary(set.id);

  const products = set.products.map((p) => {
    const priced = headlineCandidates(p.offers).filter(
      (o): o is (typeof p.offers)[number] & { price: number } => o.price !== null
    );
    const inStock = priced.filter((o) => o.stockStatus === "IN_STOCK");
    const pool = inStock.length > 0 ? inStock : priced;
    const best =
      pool.length > 0 ? pool.reduce((a, b) => (b.price < a.price ? b : a)) : null;
    return {
      ...p,
      lowestPrice: best?.price ?? null,
      lowestPriceStockStatus: best ? shownStockStatus(best) : null,
      inStockCount: p.offers.filter((o) => o.stockStatus === "IN_STOCK").length,
    };
  });

  // Räknas ur produkterna vi redan hämtat — ingen extra fråga för siffran under
  // bevakningsknappen ("larm på 26 sealed-produkter").
  const sealedCount = products.filter((p) => isSealedCategory(p.category)).length;

  // SETETS SAMMANSÄTTNING — räknas ur produkterna vi REDAN hämtat. Ingen ny fråga:
  // `card.rarity` ligger redan i `getSet`s select och `lowestPrice` är uräknad ovan.
  // ⛔ EN RAD PER KORT, INTE PER PRODUKT: Base-setets tryckningar (Unlimited /
  // Shadowless / 1st Edition) är tre `Product` på SAMMA `cardId` — utan dedupen
  // hade "Rare Holo" räknats tre gånger. Priset som representerar kortet är det
  // LÄGSTA kända bland dess tryckningar, dvs vad det kostar att få ett.
  // Sealed (utan `card`) hålls utanför: en boosterbox har ingen sällsynthet.
  const compositionByCard = new Map<string, CompositionCard>();
  for (const p of products) {
    if (!p.cardId || !p.card) continue;
    const prev = compositionByCard.get(p.cardId);
    const priceOre =
      prev?.priceOre != null && p.lowestPrice != null
        ? Math.min(prev.priceOre, p.lowestPrice)
        : (prev?.priceOre ?? p.lowestPrice);
    compositionByCard.set(p.cardId, { rarity: p.card.rarity, priceOre });
  }
  const composition = computeSetComposition([...compositionByCard.values()]);

  // Speglar EXAKT den synliga stigen nedan (Set / {set.name}): samma två steg, samma
  // ordning, samma namn. Strukturerad data som påstår något sidan inte visar är det
  // Google utfärdar manuella åtgärder för — här finns per konstruktion inget glapp.
  // ⛔ Ingen ny fråga: namnet kommer ur `getSet` ovan och id:t ur `params`.
  // Noden bor därför i sidan och inte i `generateMetadata` — Metadata-API:t skriver
  // `<meta>`/`<link>`, JSON-LD måste renderas som en tagg i själva sidan.
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: t("breadcrumb"),
        item: localeUrl(params.locale, "/sets"),
      },
      {
        "@type": "ListItem",
        position: 2,
        name: set.name,
        item: localeUrl(params.locale, setPath(set)),
      },
    ],
  };

  return (
    // Mobil: undersida med appens bakåtcirkel (SubpageHeader, rutten står i
    // lib/subpage-routes.ts) + kant-svep tillbaka; namnet bor i raden, så h1:an
    // och seriebrickan visas bara på desktop där brödsmulorna finns.
    // `pt-6` på mobil = samma tal som SubpageHeaders `-mt-6`; desktop behåller py-10.
    <SwipeBack fallback="/sets" coverViewport viewportInset="safe">
      <div className="mx-auto max-w-7xl px-2.5 pb-[calc(var(--bottom-tabs-space)+1rem)] pt-6 sm:px-6 lg:pb-10 lg:pt-10">
        {/* <-escapen: JSON.stringify escapar inte "<", så ett setnamn med
            "</script>" skulle annars bryta sig ut ur script-taggen. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c"),
          }}
        />
        <SubpageHeader title={set.name} subtitle={set.series} fallback="/sets" mobileOnly />
        <nav aria-label={t("breadcrumb")} className="mb-6 hidden text-sm text-ink-muted lg:block">
          <Link href="/sets" className="hover:text-ink">{t("breadcrumb")}</Link>
          <span className="mx-2 text-ink-faint" aria-hidden="true">/</span>
          <span className="text-ink">{set.name}</span>
        </nav>

        {/* Setets rubrikkort — samma som i Utforska (ägaren 2026-10-16: den gamla rubriken,
            stapeln och sammansättningstabellen överst var för tunga). Framsteget ritas
            klient-sida (ISR-regeln). Bevaka-knappen finns BARA när setet har sealed att
            bevaka — annars vore den ett löfte om larm som aldrig kan avfyras. */}
        {summary && (
          <SetHero
            set={summary}
            heading="h1"
            actions={
              <div className="flex flex-col gap-2 sm:items-end">
                {sealedCount > 0 && <SetWatchButton setId={set.id} setName={set.name} sealedCount={sealedCount} />}
                {guide && (
                  <Link href={`/guider/${guide.slug}`} className="text-xs font-semibold text-holo-cyan hover:underline">
                    {tGuides("readGuide", { name: set.name })}
                  </Link>
                )}
              </div>
            }
          />
        )}

        {products.length === 0 ? (
          <EmptyState
            className="mt-8"
            icon={<IconPackage size={32} />}
            title={t("emptyProductsTitle")}
            description={t("emptyProductsDesc")}
          />
        ) : (
          <SetProductGrid
            setId={set.id}
            products={products.map((p) => ({
              id: p.id,
              slug: p.slug,
              title: p.title,
              imageUrl: p.imageUrl,
              category: p.category,
              cardId: p.cardId,
              setId: set.id,
              setName: set.name,
              setTotalCards: set.totalCards,
              cardName: p.card?.name ?? null,
              cardNumber: p.card?.number ?? null,
              cardRarity: p.card?.rarity ?? null,
              variantLabel: p.variantLabel,
              lowestPrice: p.lowestPrice,
              stockStatus: p.lowestPriceStockStatus,
              retailerCount: p.inStockCount,
            }))}
          />
        )}

        {/* Sammansättningen (sällsyntheter + pris) — hopfälld längst ned, inte överst. */}
        {composition.rows.length > 0 && (
          <details className="group mt-10 rounded-xl border border-surface-border">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold text-ink">
              {t("compositionToggle")}
              <span className="text-ink-faint transition-transform group-open:rotate-180" aria-hidden>
                ▾
              </span>
            </summary>
            <div className="px-4 pb-4">
              <SetComposition composition={composition} />
            </div>
          </details>
        )}
      </div>
    </SwipeBack>
  );
}
