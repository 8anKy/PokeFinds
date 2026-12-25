import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { cookies } from "next/headers";
import { VALUE_SOURCE_COOKIE, effectiveValueSource, parseValueSource } from "@/lib/tradera-value";
import { auth } from "@/lib/auth";
import { listCollection, computeCollectionValue, valueCollectionItems } from "@/services/collection";
import { loadSetDenominators, buildSetPortfolio } from "@/services/set-portfolio";
import { listSales } from "@/services/sales";
import { syncSoldCollectionItems } from "@/jobs/tradera-sold-sync";
import { collectionImportPublic } from "@/lib/collection-import-gate";
import { listPortfolios, portfolioAllowance } from "@/services/portfolios";
import { portfolioItemWhere } from "@/lib/portfolio-limit";
import { isSealedCollectionItem } from "@/lib/collection-labels";
import { toCollectionRows } from "./collection-row";
import { pickMovers } from "./samling-v2-logic";
import { slugsForCards } from "./collection-server";
import { SamlingV2 } from "./samling-v2";
import { SamlingGuest } from "./samling-guest";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Collection");
  return { title: t("metaTitle") };
}

/**
 * SAMLINGEN. Hela ytan ritas av `SamlingV2` (telefon OCH bred skärm) sedan 2026-12-01 — den gamla
 * vyn (rutnät med Sälj-knappar, nyckeltalskort, tabell) är borttagen. Sajtens sidhuvud är orört på
 * bred skärm; på telefonen göms det (pärmknappen är skärmens översta rad).
 */
export default async function CollectionPage(
  props: {
    /** `parm` = vald pärm (id). Utelämnad = hela samlingen. */
    searchParams?: Promise<{ parm?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const session = await auth();
  // Inte inloggad: exempelkort + "Skanna ditt första kort", eller gästens egna kort som sparats
  // på telefonen (samling-guest.tsx). Ingen omdirigering.
  if (!session?.user) return <SamlingGuest />;
  const userId = session.user.id;
  const t = await getTranslations("Collection");

  // Ta bort sålda Tradera-annonser innan samlingen listas (känns "direkt" för
  // säljaren). No-op + inget Tradera-anrop när användaren inte har utlagda objekt.
  await syncSoldCollectionItems(userId).catch((e) => console.error("[samling] sålt-synk misslyckades:", e));

  const isPremium = session.user.isPro;
  // Värdekällan (Pro-växeln Cardmarket/Tradera, 2026-12-05): kakan bär valet, planen avgör.
  const valueSource = effectiveValueSource(parseValueSource((await cookies()).get(VALUE_SOURCE_COOKIE)?.value), isPremium);
  const locale = (await getLocale()) === "en" ? "en" : "sv";

  // PÄRMEN FÖRST: värde, graf, vinst och topplista räknas för den valda pärmen,
  // medan set-kompletteringen alltid ser hela samlingen (en privat pärm är
  // fortfarande ens kort). Ett okänt/främmande id i URL:en = "Alla", tyst.
  const [portfolios, allowance] = await Promise.all([listPortfolios(userId, { locale }), portfolioAllowance(userId, isPremium)]);
  const selectedPortfolio = portfolios.find((p) => p.id === searchParams?.parm) ?? null;
  const portfolioFilter = selectedPortfolio ? portfolioItemWhere(selectedPortfolio) : undefined;

  const [allItems, value, sales, setDenominators] = await Promise.all([
    listCollection(userId),
    // Gratis: max 6 mån historik. Premium: full (range-väljaren styr visningen).
    // Graderade poster värderas på sålda affärer — Pro (ägarbeslut 2026-10-15).
    computeCollectionValue(userId, { maxDays: isPremium ? null : 183, portfolio: portfolioFilter, graded: isPremium, source: valueSource }),
    listSales(userId),
    // Nämnarna per set är IDENTISKA för alla användare och cachas globalt 24 h.
    loadSetDenominators(),
  ]);
  // Raderna (rutnätet) följer pärmvalet; set-raderna byggs ur ALLA.
  const items = portfolioFilter ? allItems.filter((i) => i.portfolioId === portfolioFilter.portfolioId) : allItems;

  const slugByCard = await slugsForCards(items.map((i) => i.cardId).filter((v): v is string => v != null));
  const rows = toCollectionRows(items, { values: value.itemValues, graded: value.itemGraded, sources: value.itemSources, slugByCard, unknownName: t("unknownItem") });

  // Set-raderna byggs i MINNET ur data sidan redan hämtat. ⛔ Över HELA samlingen — en privat
  // pärm är fortfarande ens kort, och set-fliken får aldrig säga "du saknar kort du har". Med en
  // pärm vald bär `value.itemValues` bara den pärmens värden, så resten värderas i en egen pass.
  const setValues = portfolioFilter ? Object.fromEntries(await valueCollectionItems(allItems, { graded: isPremium, source: valueSource })) : value.itemValues;
  const setRows = buildSetPortfolio(allItems, setValues, setDenominators);

  const chartData = value.valueOverTime.map((p) => ({ date: p.date, price: p.value }));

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

  // movers bär ingen slug — men dess id = samlingspostens id, samma som raderna.
  const slugByItem = new Map(rows.map((r) => [r.id, r.slug]));

  return (
    <>
      {/* Telefonen har ingen sajtrubrik i samlingen: pärmknappen är skärmens översta rad. */}
      <style>{`@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}`}</style>
      <SamlingV2
        rows={rows}
        portfolios={portfolios}
        selectedPortfolioId={selectedPortfolio?.id ?? null}
        canCreatePortfolio={allowance.canCreate}
        isPro={isPremium}
        valueSource={valueSource}
        totalValue={value.totalValue}
        itemCount={value.itemCount}
        chart={chartData}
        // Vinsten räknas bara på poster som HAR ett köppris (vi hittar aldrig på ett inköpspris).
        profit={{ has: value.profitItemCount > 0, amount: value.profit, cost: value.totalCost, excluded: value.profitExcludedCount }}
        // Bara lyft som betyder något (minst 20 kr och 5 % på sju dagar), störst lyft i kronor först.
        movers={pickMovers(value.movers).map((m) => ({ id: m.id, name: m.name, imageUrl: m.imageUrl ?? null, value: m.value, percent: m.percent, gain: m.gain, slug: slugByItem.get(m.id) ?? null }))}
        shareTop={shareTop}
        setRows={setRows}
        sales={sales}
        importEnabled={collectionImportPublic()}
      />
    </>
  );
}
