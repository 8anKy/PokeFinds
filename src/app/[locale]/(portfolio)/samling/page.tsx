import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listCollection, computeCollectionValue, valueCollectionItems } from "@/services/collection";
import { loadSetDenominators, buildSetPortfolio } from "@/services/set-portfolio";
import { listSales } from "@/services/sales";
import { syncSoldCollectionItems } from "@/jobs/tradera-sold-sync";
import { formatPrice, formatPercent } from "@/lib/format";
import { StatCard } from "@/components/features/stat-card";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { CollectionValueChart } from "./collection-value-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  IconGem,
  IconPackage,
  IconReceipt,
  IconTrendingDown,
  IconTrendingUp,
  IconUpload,
} from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/button";
import { CollectionClient, type CollectionRow } from "./collection-client";
import { MobileCollectionGrid } from "./mobile-collection-grid";
import { previewAllowedFor } from "@/lib/feature-preview";
import { PortfolioTabs } from "./portfolio-tabs";
import { SoldList } from "./sold-list";
import { SetProgressList } from "./set-progress-list";
import { GuestPortfolio } from "./guest-portfolio";
import { collectionImportPublic } from "@/lib/collection-import-gate";
import { listPortfolios, portfolioAllowance } from "@/services/portfolios";
import { portfolioItemWhere } from "@/lib/portfolio-limit";
import { isSealedCollectionItem } from "@/lib/collection-labels";
import { PortfolioBar, PortfolioManageButton } from "./portfolio-bar";
import { CollectionShareButton } from "./collection-share-button";
import { SamlingV2 } from "./samling-v2";
import { SamlingGuest } from "./samling-guest";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Collection");
  return { title: t("metaTitle") };
}

export default async function CollectionPage({
  searchParams,
}: {
  /** `parm` = vald pärm (id). Utelämnad = hela samlingen. */
  searchParams?: { parm?: string };
}) {
  const session = await auth();
  // Gäst: vad portföljen gör + Skapa konto/Logga in — ingen omdirigering (QA 2026-09-05).
  // Nya gästvyn (samla utan konto, korten sparas på telefonen) ritas när den är släppt för alla
  // eller påslagen för enheten med /samling?v2=1 — annars den gamla sidan.
  if (!session?.user) return <SamlingGuest publicOn={previewAllowedFor("SAMLING_V2", null)} fallback={<GuestPortfolio />} />;
  const userId = session.user.id;
  const t = await getTranslations("Collection");

  // Ta bort sålda Tradera-annonser innan samlingen listas (känns "direkt" för
  // säljaren). No-op + inget Tradera-anrop när användaren inte har utlagda objekt.
  await syncSoldCollectionItems(userId).catch((e) =>
    console.error("[samling] sålt-synk misslyckades:", e)
  );

  const isPremium = session.user.isPro;
  const importEnabled = collectionImportPublic();
  const locale = (await getLocale()) === "en" ? "en" : "sv";

  // PÄRMEN FÖRST: värde, graf, vinst och topplista räknas för den valda pärmen,
  // medan set-kompletteringen alltid ser hela samlingen (en privat pärm är
  // fortfarande ens kort). Ett okänt/främmande id i URL:en = "Alla", tyst.
  const [portfolios, allowance] = await Promise.all([
    listPortfolios(userId, { locale }),
    portfolioAllowance(userId, isPremium),
  ]);
  const selectedPortfolio = portfolios.find((p) => p.id === searchParams?.parm) ?? null;
  const portfolioFilter = selectedPortfolio ? portfolioItemWhere(selectedPortfolio) : undefined;

  const [allItems, value, sales, setDenominators] = await Promise.all([
    listCollection(userId),
    // Gratis: max 6 mån historik. Premium: full (range-väljaren styr visningen).
    // Graderade poster värderas på sålda affärer — Pro (ägarbeslut 2026-10-15).
    computeCollectionValue(userId, {
      maxDays: isPremium ? null : 183,
      portfolio: portfolioFilter,
      graded: isPremium,
    }),
    listSales(userId),
    // Nämnarna per set är IDENTISKA för alla användare och cachas globalt 24 h
    // — en cache-träff kostar noll Neon-rundturer, och en miss är EN sats som
    // rider på en request som redan väckt databasen.
    loadSetDenominators(),
  ]);
  // Raderna nedan (rutnät/tabell) följer pärmvalet; set-raderna byggs ur ALLA.
  const items = portfolioFilter
    ? allItems.filter((i) => i.portfolioId === portfolioFilter.portfolioId)
    : allItems;

  // Slug per singel-kort → produktsida att inspektera (kortets billigaste produkt).
  const slugByCard = new Map<string, string>();
  const cardIds = items.map((i) => i.cardId).filter((v): v is string => v != null);
  if (cardIds.length > 0) {
    const cardProducts = await prisma.product.findMany({
      where: { cardId: { in: cardIds } },
      select: { cardId: true, slug: true, lowestPriceOre: true },
    });
    const bestPrice = new Map<string, number>();
    for (const p of cardProducts) {
      if (!p.cardId) continue;
      const lp = p.lowestPriceOre ?? Number.MAX_SAFE_INTEGER;
      const prev = bestPrice.get(p.cardId);
      if (prev == null || lp < prev) {
        bestPrice.set(p.cardId, lp);
        slugByCard.set(p.cardId, p.slug);
      }
    }
  }

  const rows: CollectionRow[] = items.map((item) => ({
    id: item.id,
    // Bär med identiteten — gränssnittet grupperar POSTER (flera köp av samma
    // vara) på den, aldrig på namnet.
    cardId: item.cardId,
    productId: item.productId,
    name: item.card?.name ?? item.product?.title ?? item.customTitle ?? item.notes ?? t("unknownItem"),
    slug: item.product?.slug ?? (item.cardId ? slugByCard.get(item.cardId) ?? null : null),
    imageUrl: item.imageUrl ?? item.card?.imageUrl ?? item.product?.imageUrl ?? null,
    setName: item.card?.set?.name ?? null,
    quantity: item.quantity,
    condition: item.condition,
    language: item.language,
    purchasePrice: item.purchasePrice,
    purchaseDate: item.purchaseDate ? item.purchaseDate.toISOString() : null,
    addedAt: item.createdAt.toISOString(),
    traderaListed: item.traderaItemId != null,
    // Live Cardmarket-trend (faller tillbaka på lagrad ögonblicksbild).
    estimatedValue: value.itemValues[item.id] ?? item.estimatedValue,
    gradingCompany: item.gradingCompany,
    grade: item.grade,
    // Graderad post (Pro): vad värdet bygger på. undefined = ograderad eller gratiskonto.
    gradedValue: value.itemGraded[item.id],
    notes: item.notes,
    portfolioId: item.portfolioId,
    sealed: isSealedCollectionItem(item),
    favorite: item.favorite,
  }));

  // Set-raderna byggs i MINNET ur data sidan redan hämtat — noll extra
  // Neon-rundturer. `itemValues` är värde per styck; aggregeringen multiplicerar
  // med antalet, precis som totalvärdet ovanför gör. ⛔ Över HELA samlingen —
  // en privat pärm är fortfarande ens kort, och set-fliken får aldrig säga "du
  // saknar kort du har". Med en pärm vald bär `value.itemValues` bara den
  // pärmens värden, så resten värderas i en egen pass (en fråga till, på en
  // databas som redan är vaken av sidan).
  const setValues = portfolioFilter
    ? Object.fromEntries(await valueCollectionItems(allItems, { graded: isPremium }))
    : value.itemValues;
  const setRows = buildSetPortfolio(allItems, setValues, setDenominators);

  const chartData = value.valueOverTime.map((p) => ({
    date: p.date,
    price: p.value,
  }));

  // ÄRLIGHETSNOT: vinsten räknas bara på poster som HAR ett köppris (vi backfyller aldrig
  // ett påhittat inköpspris ur marknadsvärdet). Då måste siffran säga hur många poster den
  // INTE omfattar — annars läser man den som "hela samlingens vinst".
  const hasProfitBasis = value.profitItemCount > 0;
  const profitNote =
    value.uniqueItems === 0 // tom samling: tomläget säger redan allt
      ? null
      : !hasProfitBasis
        ? t("profitNoBasisNote")
        : value.profitExcludedCount > 0
          ? t("profitExcludedNote", {
              count: value.profitExcludedCount,
              total: value.uniqueItems,
            })
          : null;
  // Utan en enda kostnadsbas är kostnad och vinst inte "0 kr" — de är OKÄNDA. En nolla
  // hade lästs som "du ligger på plus minus noll", vilket är ett påstående vi inte kan göra.
  const unknownStat = <span className="text-ink-faint">–</span>;

  // Delningsbildens solfjäder: de tre mest värdefulla posterna, katalogbilden först
  // (laddas med CORS) och användarens eget foto som reserv.
  const itemById = new Map(items.map((i) => [i.id, i]));
  const shareTop = value.topItems.slice(0, 3).flatMap((top) => {
    const i = itemById.get(top.id);
    if (!i) return [];
    return [
      {
        imageUrl: i.card?.imageUrl ?? i.product?.imageUrl ?? null,
        fallbackImageUrl: i.imageUrl ?? null,
        shape: isSealedCollectionItem(i) ? ("box" as const) : ("card" as const),
      },
    ];
  });

  const topMovers = value.movers.slice(0, 2);
  // movers bär ingen slug — men dess id = samlings-objektets id, samma som rows
  // (som redan löst produkt-sluggen) → slå upp där så korten blir klickbara.
  const slugByItem = new Map(rows.map((r) => [r.id, r.slug]));

  // NYA SAMLINGEN (mobil): hela ytan ritas av SamlingV2. Gamla vyn ligger kvar för bred skärm
  // och för alla som inte har förhandsvisningen — de två ritas aldrig samtidigt på telefonen.
  const samlingV2 = previewAllowedFor("SAMLING_V2", session.user);

  return (
    <>
    {samlingV2 && (
      <>
        {/* Nya vyn har ingen sajtrubrik på telefonen: pärmknappen är skärmens översta rad. */}
        <style>{`@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}`}</style>
        <SamlingV2
          rows={rows}
          portfolios={portfolios}
          selectedPortfolioId={selectedPortfolio?.id ?? null}
          canCreatePortfolio={allowance.canCreate}
          isPro={isPremium}
          totalValue={value.totalValue}
          itemCount={value.itemCount}
          chart={chartData}
          profit={{ has: hasProfitBasis, amount: value.profit, cost: value.totalCost, excluded: value.profitExcludedCount }}
          movers={topMovers.map((m) => ({ id: m.id, name: m.name, imageUrl: m.imageUrl ?? null, value: m.value ?? null, percent: m.percent, slug: slugByItem.get(m.id) ?? null }))}
          shareTop={shareTop}
          setRows={setRows}
          sales={sales}
        />
      </>
    )}
    <div className={samlingV2 ? "hidden space-y-8 lg:block" : "space-y-8"}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold text-ink">{t("h1")}</h1>
        <div className="flex items-center gap-2">
          {importEnabled && (
            <LinkButton href="/samling/importera" variant="secondary" size="sm" className="lg:hidden">
              <IconUpload size={15} />
              {t("importCsv")}
            </LinkButton>
          )}
          {value.totalValue > 0 && (
            <CollectionShareButton
              portfolioName={selectedPortfolio?.name ?? null}
              totalValue={value.totalValue}
              itemCount={value.itemCount}
              chart={chartData}
              top={shareTop}
            />
          )}
          <PortfolioManageButton
            portfolios={portfolios}
            selectedId={selectedPortfolio?.id ?? null}
          />
        </div>
      </div>

      <PortfolioBar
        portfolios={portfolios}
        selectedId={selectedPortfolio?.id ?? null}
        canCreate={allowance.canCreate}
      />

      <PortfolioTabs
        soldCount={sales.length}
        sold={<SoldList sales={sales} />}
        sets={<SetProgressList rows={setRows} />}
        collection={
          <div className="space-y-8">
      {/* Mobil-hero: totalt värde + förändring över vald period + graf */}
      <section className="lg:hidden">
        <CollectionValueChart
          data={chartData}
          isPremium={isPremium}
          bleed
          totalValue={value.totalValue}
        />
        {/* Vinst/förlust på mobil — desktopens nyckeltalskort är dolda här, och utan den
            här raden skulle telefonen (appens huvudyta) sakna totalen helt. Visas bara
            när MINST en post har köppris: en vinst räknad på noll poster är ingen vinst. */}
        {hasProfitBasis && (
          <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm text-ink-muted">{t("statProfit")}</span>
            <span
              className={`font-display text-lg font-bold tabular-nums ${
                value.profit > 0 ? "text-rise" : value.profit < 0 ? "text-fall" : "text-ink-muted"
              }`}
            >
              {value.profit > 0 ? "+" : ""}
              {formatPrice(value.profit)}
            </span>
            {value.profitPercent != null && (
              <span
                className={`text-sm font-medium tabular-nums ${
                  value.profit > 0 ? "text-rise" : value.profit < 0 ? "text-fall" : "text-ink-muted"
                }`}
              >
                ({formatPercent(value.profitPercent)})
              </span>
            )}
          </div>
        )}
        {profitNote && <p className="mt-1 text-xs text-ink-faint">{profitNote}</p>}
      </section>

      {/* Nyckeltal — desktop */}
      <div className="hidden lg:block">
        <div className="stagger-list grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t("statTotalValue")}
            value={<AnimatedNumber value={value.totalValue} />}
            icon={<IconGem size={20} />}
          />
          <StatCard
            label={t("statTotalCost")}
            value={hasProfitBasis ? <AnimatedNumber value={value.totalCost} /> : unknownStat}
            icon={<IconReceipt size={20} />}
          />
          <StatCard
            label={t("statProfit")}
            value={hasProfitBasis ? <AnimatedNumber value={value.profit} /> : unknownStat}
            change={value.profitPercent ?? undefined}
            icon={value.profit >= 0 ? <IconTrendingUp size={20} /> : <IconTrendingDown size={20} />}
          />
          <StatCard label={t("statItemCount")} value={<AnimatedNumber value={value.itemCount} kind="int" />} icon={<IconPackage size={20} />} />
        </div>
        {/* Kostnad och vinst gäller BARA poster med köppris — säg hur många som utelämnats,
            annars läses vinsten som hela samlingens. */}
        {profitNote && <p className="mt-2 text-xs text-ink-faint">{profitNote}</p>}
      </div>

      <div className="hidden gap-6 lg:grid lg:grid-cols-3">
        {/* Värdeutveckling */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t("valueTrend")}</CardTitle>
          </CardHeader>
          <CardContent>
            <CollectionValueChart data={chartData} isPremium={isPremium} />
          </CardContent>
        </Card>

        {/* Mest värdefulla — lista (desktop) */}
        <Card className="hidden lg:block">
          <CardHeader>
            <CardTitle>{t("mostValuable")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {value.topItems.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-muted">
                {t("noValuable")}
              </p>
            ) : (
              <ol className="divide-y divide-surface-border">
                {value.topItems.map((item, index) => (
                  <li key={item.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-holo-cyan/10 text-xs font-bold text-holo-cyan">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{item.name}</p>
                      <p className="text-xs text-ink-muted">
                        {t("pieces", { count: item.quantity })} · {formatPrice(item.estimatedValue)} {t("perPiece")}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">
                      {formatPrice(item.totalValue)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top movers — störst prisökning senaste 7 dagarna (mobil) */}
      {topMovers.length > 0 && (
        <section className="lg:hidden">
          <h2 className="mb-3 font-display text-xl font-bold text-ink">{t("topMovers")}</h2>
          <div className="grid grid-cols-2 gap-3">
            {topMovers.map((m) => {
              const slug = slugByItem.get(m.id);
              const content = (
                <>
                  {/* Svart brunn, samma som Utforska-kortet — se mobile-collection-grid.tsx. */}
                  <div className="h-28 w-full overflow-hidden rounded-lg bg-surface">
                    {m.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={m.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-ink-faint">
                        <IconPackage size={26} />
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs font-medium text-ink-muted">{m.name}</p>
                  <div className="flex items-baseline justify-between gap-1.5">
                    <span className="whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-ink">
                      {m.value != null ? formatPrice(m.value) : "–"}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-rise">
                      {formatPercent(m.percent)}
                    </span>
                  </div>
                </>
              );
              const cls = "card-surface pressable flex flex-col gap-2 p-3";
              return slug ? (
                <Link key={m.id} href={`/produkter/${slug}`} prefetch={false} className={cls}>
                  {content}
                </Link>
              ) : (
                <div key={m.id} className={cls}>
                  {content}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Verktyg (lägg till / export) + tomläget — desktop. Tabellen är ersatt av
          rutnätet nedan (ägarbeslut 2026-09-22). */}
      <div className="hidden lg:block">
        <CollectionClient
          initialItems={rows}
          portfolios={portfolios}
          selectedPortfolioId={selectedPortfolio?.id ?? null}
          importEnabled={importEnabled}
          showTable={false}
        />
      </div>

      {/* Samlingen som rutnät — mobil OCH desktop. Tryck = öppna produkten,
          håll inne (touch) / "Välj" = väljläge. */}
      {rows.length > 0 && <MobileCollectionGrid rows={rows} portfolios={portfolios} isPro={isPremium} sellFlow={previewAllowedFor("SELL_FLOW", session.user)} />}
          </div>
        }
      />
    </div>
    </>
  );
}
