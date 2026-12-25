import type { Metadata } from "next";
import { alternatesFor } from "@/lib/canonical";
import { headers } from "next/headers";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { cachedRead } from "@/lib/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { overIpLimit } from "@/lib/public-limit";
import { NOT_HIDDEN } from "@/lib/product-visibility";
import {
  getExploreFeed,
  HIDDEN_CATEGORIES,
  NON_STORE_RETAILER_NAMES,
  type ProductSort,
  type SearchProductsParams,
} from "@/services/products";
import { getExploreFacets } from "@/services/explore-facets";
import type { CardLanguage, Game, ProductCategory } from "@prisma/client";
import { previewAllowedFor } from "@/lib/feature-preview";
import { DEFAULT_GAME, gameFromParam, gameHasLanguageChoice, gameParam } from "@/lib/game";
import { CATEGORY_LABELS } from "@/components/features/product-card";
import { ExploreFeed } from "@/components/features/explore-feed";
import { ExploreFilterBar } from "@/components/features/explore-filter-bar";
import { JoinUsCard } from "@/components/features/join-us-card";
import { AppStoreBadge } from "@/components/layout/app-store-badge";
import { ExploreSearchRow } from "@/components/features/explore-search-row";
import {
  ExploreActiveChips,
  ExploreFilterPanel,
  ExploreQuickRow,
} from "@/components/features/explore-filter-panel";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconSearch } from "@/components/ui/icons";
import { SiteSchema } from "@/components/seo/site-schema";
import { SetHero } from "@/components/features/set-hero";
import { getSetSummary, progressTotal, onePieceSetCodes } from "@/services/sets-gallery";
import { loadSetDenominators } from "@/services/set-portfolio";
import { Link } from "@/i18n/navigation";
import { StreakCard } from "@/components/features/streak/streak-card";
import { HIDDEN_FEATURES } from "@/lib/hidden-features";

export const dynamic = "force-dynamic";

export async function generateMetadata(
  props: {
    params: Promise<{ locale: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const t = await getTranslations({ locale: params.locale, namespace: "Products" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
    alternates: alternatesFor(params.locale, "/produkter"),
  };
}

const PAGE_SIZE = 24;

// Filterfacetterna (set-/butikslistor) ändras ~aldrig men sidan är force-dynamic
// (searchParams) → utan cache kördes de tre frågorna på VARJE sidvisning/crawl-träff
// (~900k CardSet-skanningar på Neon). 1h TTL är osynlig för användare.
// logoUrl + series driver mobilens set-sheet (logotypbrickor grupperade på serie).
// Samma cachade fråga som desktop-sidofältets <select> — inga extra Neon-läsningar.
const getFilterSets = cachedRead(
  (game: Game = DEFAULT_GAME) =>
    prisma.cardSet.findMany({
      // `language` driver flikarna Engelska/Japanska i set-arket. Japanska set
      // skapas bara när vi FAKTISKT säljer något ur dem (jp-set-label.ts), så
      // listan behöver ingen produktfiltrering — varje japansk bricka leder till
      // träffar. De saknar logotyp (ingen leverantör publicerar japanska
      // setlogotyper) och faller tillbaka på kortikonen, precis som EN-set utan bild.
      // releaseDate + externalId: set-arkets era-rubriker och listningsregel (lib/set-era, lib/set-listing).
      // Samma urval som /sets: ett set vars produkter alla är dolda (Mega Evolution Energy,
      // ägarbeslut 2026-10-05) har inget att visa — det stod i arket men inte på /sets.
      // Bara det valda kortspelets set (2026-11-10, One Piece).
      where: { game, products: { some: NOT_HIDDEN } },
      select: { id: true, name: true, logoUrl: true, series: true, language: true, releaseDate: true, externalId: true, game: true },
      // nulls: "last" — Postgres lägger NULL FÖRST vid DESC, så ett set utan
      // releaseDate (t.ex. ett promo-set vi skapat innan pokemontcg.io har det)
      // hamnade överst i filtret som om det vore det allra nyaste.
      orderBy: { releaseDate: { sort: "desc", nulls: "last" } },
    }),
  "produkterFilterSets",
  3600
);
/**
 * Butiksfiltret listar bara butiker vi FAKTISKT har annonser från.
 *
 * ⛔ `offers: { some: {} }` — inte "i lager just nu". Skillnaden är hela poängen:
 *    · Spel & Sånt och Spelbutiken är seed-rader från 2026-06-11 som ALDRIG fått en
 *      enda offer (Spel & Sånt har ingen adapter, Spelbutiken är nedlagd). De låg
 *      ändå i filtret som val vars enda möjliga svar var "0 produkter".
 *    · Spelexperten hade 222 annonser men 0 i lager 2026-09-07 (hela sealed-sortimentet
 *      slutsålt, bara pärmar och sleeves kvar). Den butiken SKA stå kvar med siffran 0 —
 *      "vi bevakar butiken, den har inget just nu" är ett ärligt svar, och ett filter
 *      där butiker försvinner och dyker upp med lagersaldot är omöjligt att lita på.
 */
const getFilterRetailers = cachedRead(
  () =>
    prisma.retailer.findMany({
      where: {
        isActive: true,
        name: { notIn: NON_STORE_RETAILER_NAMES },
        offers: { some: {} },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  "produkterFilterRetailers",
  3600
);

// value = URL-parameter (stabil), key = översättningsnyckel (Products.sort.*).
/**
 * ORDNINGEN ÄR GRUPPERAD EFTER AVSIKT, inte historisk (listan hade vuxit fram i den
 * ordning sorteringarna byggts): först relevans, sedan PRIS (de tre som handlar om
 * vad varan kostar, inklusive prisfallet), sedan ORDNING (kortnummer och bokstav —
 * "bläddra som i en pärm"), sist MARKNAD (signaler om vad andra gör). Motsatspar
 * står alltid intill varandra, stigande före fallande.
 *
 * Index 0 är dessutom katalogens standard (`defaultSort` i ExploreFilterBar) → "Bäst
 * matchning" måste ligga först även tekniskt, inte bara visuellt.
 *
 * "Mest populär" (ren engagemangsvolym) är ersatt av "Bäst matchning" 2026-07-29:
 * relevans × kvalitet, plus dina egna bevakningar/samling. Volymen finns kvar som en
 * INGREDIENS i poängen. Gamla länkar med ?sortera=popular funkar (normalizeSort).
 */
const SORT_OPTIONS: { value: string; key: string; sort: ProductSort; adminOnly?: boolean }[] = [
  // Relevans
  { value: "basta-traff", key: "best_match", sort: "best_match" },
  // Pris
  { value: "lagsta-pris", key: "price_asc", sort: "price_asc" },
  { value: "hogsta-pris", key: "price_desc", sort: "price_desc" },
  { value: "prisfall", key: "biggest_drop", sort: "biggest_drop" },
  // Ordning
  { value: "kortnummer", key: "card_number_asc", sort: "card_number_asc" },
  { value: "kortnummer-fallande", key: "card_number_desc", sort: "card_number_desc" },
  { value: "a-o", key: "title_asc", sort: "title_asc" },
  { value: "o-a", key: "title_desc", sort: "title_desc" },
  // Marknad
  { value: "trend", key: "trending", sort: "trending" },
  { value: "bevakad", key: "most_watched", sort: "most_watched" },
  { value: "restock", key: "recently_restocked", sort: "recently_restocked" },
  // Drift (ADMIN-ONLY)
  // Sist i listan med flit: den svarar på "vad drog importen in i natt?", inte på
  // någon fråga en besökare ställer. Lades till efter wave 5, som skapade 898
  // produkter på en natt varav 118 aldrig skulle ha kommit in i katalogen.
  { value: "nyligen-tillagd", key: "recently_added", sort: "recently_added", adminOnly: true },
  // "Fynd" borttaget ur filtret 2026-07-21 (ägarbeslut). Sorteringen finns kvar i
  // feed-API:t och services/products, så filtret kan tas tillbaka med en rad här.
];

// Giltiga språknycklar (för validering av ?sprak); visning via Language-namespace.
// BARA katalogens språk (EN+JP). Förut gick ?sprak=OTHER att skicka in → man kunde
// bläddra fram just de blockade produkter som inte ska finnas i katalogen alls.
const LANGUAGE_KEYS: CardLanguage[] = ["EN", "JP"];

/** Språk som visas i katalogfiltret (övriga gömda tills vidare, 2026-06-14). */
const BROWSE_LANGUAGES: CardLanguage[] = ["EN", "JP"];

interface CatalogSearchParams {
  q?: string;
  kategori?: string;
  set?: string;
  butik?: string;
  minPris?: string;
  maxPris?: string;
  lager?: string;
  sprak?: string;
  /** Kortspelet: "one-piece"; saknas ⇒ Pokémon (src/lib/game.ts). */
  spel?: string;
  sortera?: string;
  sida?: string;
}

function parseKr(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const kr = Number(value.replace(",", "."));
  if (!Number.isFinite(kr) || kr < 0) return undefined;
  return Math.round(kr * 100); // kr → öre
}

/** "a,b,c" → ["a","b","c"]. Tom lista → undefined (= inget filter). */
function csv(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const list = value.split(",").map((v) => v.trim()).filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function buildParams(sp: CatalogSearchParams, isAdmin: boolean): SearchProductsParams {
  // Kategori/set/butik/språk är FLERVAL (kommaseparerat i URL:en). Okända värden
  // kastas tyst — en gammal länk med en borttagen butik ska visa katalogen, inte
  // ett tomt resultat.
  const category = csv(sp.kategori)?.filter(
    (v): v is ProductCategory => v in CATEGORY_LABELS
  );
  const language = csv(sp.sprak)?.filter((v): v is CardLanguage =>
    LANGUAGE_KEYS.includes(v as CardLanguage)
  );
  // Okänt/borttaget värde (t.ex. den gamla ?sortera=popular) → katalogens standard.
  // En admin-only-sortering som någon annan skriver in i URL:en behandlas likadant:
  // den finns inte för dem. Att bara utelämna alternativet ur menyn hade inte räckt —
  // ?sortera=nyligen-tillagd går att gissa, och länken kan delas vidare.
  const sort =
    SORT_OPTIONS.find((o) => o.value === sp.sortera && (!o.adminOnly || isAdmin))?.sort ?? "best_match";
  const page = Math.max(1, Number(sp.sida) || 1);
  const game = gameFromParam(sp.spel);

  return {
    query: sp.q?.trim() || undefined,
    category: category?.length ? category : undefined,
    setId: csv(sp.set),
    retailerId: csv(sp.butik),
    minPrice: parseKr(sp.minPris),
    maxPrice: parseKr(sp.maxPris),
    // ?lager=1 = i lager var som helst; ?lager=butik = i lager hos någon annan än Cardmarket.
    stockStatus: sp.lager === "1" || sp.lager === "butik" ? "IN_STOCK" : undefined,
    excludeCardmarket: sp.lager === "butik" || undefined,
    // Språkfiltret gäller båda spelen sedan japansk One Piece (2026-12-05).
    language: language?.length && gameHasLanguageChoice(game) ? language : undefined,
    game,
    sort,
    page,
    pageSize: PAGE_SIZE,
  };
}

/**
 * Nyckel som ändras så fort ett filter i URL:en ändras. Sätts på formulären så att
 * React MONTERAR OM dem vid klient-navigering — annars behåller de okontrollerade
 * <select>/<input>-noderna sina gamla DOM-värden (defaultValue skriver bara vid
 * montering). Utan detta visade sidofältet fel filter efter ett klick på ett sets
 * namn i katalogkortet, och nästa "Filtrera" skickade in de gamla värdena igen.
 * Vanlig formulär-submit är en full sidladdning → nyckeln är no-op där.
 */
function filterStateKey(sp: CatalogSearchParams): string {
  return [sp.q, sp.kategori, sp.set, sp.butik, sp.minPris, sp.maxPris, sp.lager, sp.sprak, sp.spel, sp.sortera]
    .map((v) => v ?? "")
    .join("|");
}

/** Serialiserar filtren till feed-API:ts query (engelska parametrar). */
function buildFeedQuery(p: SearchProductsParams): string {
  const s = new URLSearchParams();
  // Flervalsfälten skickas kommaseparerat — feed-routens schema delar upp dem igen.
  const join = (v: string | string[] | undefined) =>
    Array.isArray(v) ? (v.length > 0 ? v.join(",") : undefined) : v;
  if (p.query) s.set("query", p.query);
  const category = join(p.category);
  if (category) s.set("category", category);
  const setId = join(p.setId);
  if (setId) s.set("setId", setId);
  const retailerId = join(p.retailerId);
  if (retailerId) s.set("retailerId", retailerId);
  if (p.minPrice !== undefined) s.set("minPrice", String(p.minPrice));
  if (p.maxPrice !== undefined) s.set("maxPrice", String(p.maxPrice));
  if (p.stockStatus) s.set("stockStatus", p.stockStatus);
  if (p.excludeCardmarket) s.set("excludeCardmarket", "1");
  const language = join(p.language);
  if (language) s.set("language", language);
  const spel = p.game ? gameParam(p.game) : null;
  if (spel) s.set("game", spel);
  // userId skickas ALDRIG med i URL:en — feed-routen läser sessionen själv.
  s.set("sort", p.sort ?? "best_match");
  return s.toString();
}

export default async function ProductsPage(
  props: {
    params: Promise<{ locale: string }>;
    searchParams: Promise<CatalogSearchParams>;
  }
) {
  const searchParams = await props.searchParams;
  const routeParams = await props.params;
  setRequestLocale(routeParams.locale);
  const t = await getTranslations("Products");
  const tCat = await getTranslations("Category");
  const tLang = await getTranslations("Language");
  // Sessionen läses HÄR (sidan är force-dynamic) — inte i marketing-layouten, som
  // måste förbli auth-fri för att resten av katalogen ska kunna ISR-cachas.
  // JWT-sessioner → ingen DB-fråga. Bara "bäst matchning" bryr sig om vem du är.
  const session = await auth();
  const role = session?.user?.role;
  const isAdmin = role === "ADMIN" || role === "SUPERADMIN";
  // Spelväljaren (One Piece, 2026-11-10) är grindad tills lanseringen: utan grind gäller
  // Pokémon oavsett `?spel` — en gissad URL ska inte visa ett halvfärdigt spel.
  const gameChoice = previewAllowedFor("ONE_PIECE", session?.user);
  const built = buildParams(gameChoice ? searchParams : { ...searchParams, spel: undefined }, isAdmin);
  const params = { ...built, userId: session?.user?.id };
  // Facetterna är en delad 1h-cache — kostar inga extra Neon-läsningar per
  // sidvisning, bara per TTL-fönster.
  // ETT valt set ⇒ setets rubrikkort ovanför flödet (ägarbeslut 2026-10-16: /sets-rutorna
  // leder hit). Cachad 1 h per set.
  const onlySet = params.setId?.length === 1 ? params.setId[0] : null;
  // IP-taket på SÖK (bara `?q=`): varje nytt sökord är en räkning + en sökning över hela katalogen, och
  // sidan går förbi taken på /api. Över taket körs ingen sökning alls. ⛔ I sidan, inte i middleware:
  // rate-limit drar in Redis-klienten, som inte går att bygga för edge.
  const searchLimited = !!params.query && (await overIpLimit({ headers: await headers() }, "produkter-search", 120));
  const [result, rawSets, retailers, facets, setSummary, denoms] = await Promise.all([
    searchLimited ? { items: [], total: 0, hasMore: false } : getExploreFeed(params, 0, PAGE_SIZE),
    getFilterSets(params.game),
    getFilterRetailers(),
    getExploreFacets(params.game),
    onlySet ? getSetSummary(onlySet) : Promise.resolve(null),
    loadSetDenominators(),
  ]);
  // One Piece-setens koder ⇒ set-arket grupperar på settyp (lib/set-era), inte på Pokémon-eror.
  const opCodes = params.game === "ONE_PIECE" ? await onePieceSetCodes() : new Map<string, string>();
  // Set-arkets framsteg: samma nämnare som /sets (tryckningar, annars kort). Statisk 24 h-cache.
  const denomById = new Map(denoms.map((d) => [d.setId, d]));
  const sets = rawSets.map((s) => {
    const d = denomById.get(s.id);
    return { ...s, code: opCodes.get(s.id) ?? null, total: d ? progressTotal(d) : null };
  });
  const tHero = await getTranslations("SetHero");
  // ⛔ En FUNKTION, inte ett delat element: samma RSC-element renderat två gånger (mobil +
  // desktop) gav null-props i det andra (klientfel "Cannot destructure property set").
  // Mobil: smal rad utan "Alla set" (ägaren 2026-10-19); desktop behåller hela kortet.
  const setHero = (compact = false) => setSummary ? (
    <SetHero
      set={setSummary}
      compact={compact}
      actions={compact ? undefined : (
        <Link
          href="/sets"
          className="inline-flex items-center rounded-full border border-surface-border px-3 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-holo-cyan/50 hover:text-ink"
        >
          {tHero("allSets")}
        </Link>
      )}
    />
  ) : null;
  // Veckoserien visas på Utforskas startläge (inga filter/sök) för inloggade.
  const showStreak = !HIDDEN_FEATURES.streak && Boolean(session?.user) && !Object.values(searchParams).some(Boolean);
  const feedQuery = buildFeedQuery(params);
  const filterKey = filterStateKey(searchParams);

  // Färdigöversatta alternativ till mobilens chip-sheets (klientkomponenten ska
  // inte behöva känna till Category-/Language-namespacen).
  const categoryOptions = Object.keys(CATEGORY_LABELS)
    .filter((value) => !HIDDEN_CATEGORIES.includes(value as ProductCategory))
    .map((value) => ({ value, label: tCat(value) }));
  const languageOptions = BROWSE_LANGUAGES.map((value) => ({
    value,
    label: tLang(value),
  }));
  // Admin-only-alternativ når aldrig klienten för någon annan — listan är det enda
  // sorteringsmenyn (mobil-ark och desktop-sidofält) känner till.
  const visibleSortOptions = SORT_OPTIONS.filter((o) => !o.adminOnly || isAdmin);
  const sortOptionList = visibleSortOptions.map((o) => ({
    value: o.value,
    label: t(`sort.${o.key}`),
  }));

  // ── Desktop-sidofältets data: facetantal kopplas på filterlistorna ──
  const categoryCount = new Map(facets.categories.map((c) => [c.value as string, c.count]));
  const panelCategories = categoryOptions
    .map((c) => ({ ...c, count: categoryCount.get(c.value) ?? 0 }))
    .sort((a, b) => b.count - a.count);
  const setCount = new Map(facets.sets.map((s) => [s.id, s.count]));
  // logoUrl + series följer med: sidofältets set-rader visar logotypen och
  // "Bläddra bland alla set" öppnar samma logotyp-ark som mobilen (SetSheet).
  const panelSets = sets.map((s) => ({
    id: s.id,
    name: s.name,
    language: s.language,
    logoUrl: s.logoUrl,
    series: s.series,
    releaseDate: s.releaseDate,
    externalId: s.externalId,
    total: s.total,
    count: setCount.get(s.id) ?? 0,
  }));
  const retailerCount = new Map(facets.retailers.map((r) => [r.id, r.count]));
  const panelRetailers = retailers
    .map((r) => ({ value: r.id, label: r.name, count: retailerCount.get(r.id) ?? 0 }))
    .sort((a, b) => b.count - a.count);

  const currentSort =
    visibleSortOptions.find((o) => o.value === searchParams.sortera)?.value ?? SORT_OPTIONS[0].value;
  const hiddenSearchParams = {
    kategori: searchParams.kategori,
    set: searchParams.set,
    butik: searchParams.butik,
    minPris: searchParams.minPris,
    maxPris: searchParams.maxPris,
    lager: searchParams.lager,
    sprak: searchParams.sprak,
    spel: searchParams.spel,
    sortera: searchParams.sortera,
  };

  const feed = result.items.length === 0 ? (
      <EmptyState
        icon={<IconSearch size={32} />}
        title={t(searchLimited ? "searchLimitTitle" : "noMatchTitle")}
        description={t(searchLimited ? "searchLimitDesc" : "noMatchDesc")}
        action={
          <LinkButton href="/produkter" variant="secondary" size="sm">
            {t("clearFilters")}
          </LinkButton>
        }
      />
    ) : (
      // key={feedQuery} → komponenten remountas (nollställer scroll-state) när filter ändras.
      <ExploreFeed
        key={feedQuery}
        initialItems={result.items}
        initialHasMore={result.hasMore}
        feedQuery={feedQuery}
        pageSize={PAGE_SIZE}
      />
    );

  // "Nyss släppt"-rälsen (set-logotyper under feeden) är BORTTAGEN 2026-07-29
  // (ägarbeslut): utforska-fliken ska visa produkter, inte set. Setgalleriet finns
  // kvar på /sets. Frågan efter de senaste seten är borttagen med den — inte bara
  // gömd — så den inte fortsätter kosta en Neon-läsning per sidvisning.

  return (
    // Telefon: inget sidhuvud på Utforska (ägarbeslut 2026-11-27; lib/subpage-routes.ts) —
    // sökfältet är sidans överkant, 8 px under statusfältet. Bred skärm som förut.
    <div className="mx-auto max-w-7xl px-2.5 pb-6 pt-2 sm:px-6 lg:py-10">
      {/* Varumärkesschemat bor här för att `/` omdirigerar hit — /produkter ÄR
          sajtens ingång för Google. Se site-schema.tsx. */}
      {/* routeParams, INTE params — `params` är omdefinierad ovan till
          sökparametrarna och har ingen locale. */}
      <SiteSchema locale={routeParams.locale} />

      {/* Ingen synlig rubrik (ägarbeslut 2026-08-11: desktopen leder med
          sökfältet, precis som mobilen) — h1 finns kvar för skärmläsare/SEO. */}
      <h1 className="sr-only">{t("h1")}</h1>

      {/* ───────── Mobil: app-känsla ───────── */}
      {/* Sökfältet ligger kvar i ett GET-<form> (Enter = full sökning utan JS);
          snabbraden inuti navigerar klient-sida och speglar filtren som dolda fält.
          Antalsraden ("N produkter · sortering") bor under snabbraden — därav ingen
          egen rubrikrad här, och ingen luft mellan den och rutnätet. */}
      <div className="lg:hidden">
        <div className="space-y-3">
          {/* Veckoserien under sidhuvudet, ovanför sökfältet (ägarbeslut 2026-10-18). */}
          {showStreak && <StreakCard />}
          {/* App Store-brickan överst (ägarens placering) — bara mobilwebben:
              desktop har den i headern, native-appen döljer den själv. */}
          <div className="flex justify-center">
            <AppStoreBadge />
          </div>
          <form key={filterKey} method="GET" action="/produkter" data-tour="explore-search">
            <ExploreFilterBar
              gameChoice={gameChoice}
              searchParams={searchParams}
              sets={sets}
              retailers={retailers.map((r) => ({ value: r.id, label: r.name }))}
              categories={categoryOptions}
              languages={languageOptions}
              sortOptions={sortOptionList}
              total={result.total}
            />
          </form>
        </div>

        {setSummary && <div className="mb-3">{setHero(true)}</div>}

        <section>{feed}</section>
      </div>

      {/* ───────── Desktop: fullbred sökrad + sidofält + resultat ───────── */}
      <div className="hidden lg:block">
        {/* key={filterKey}: sök-/sorteringsraden bär defaultValue + dolda fält ur
            URL:en och måste MONTERAS OM vid klientnavigering (samma skäl som
            mobilformuläret ovan). relative z-30 i komponenten: under headerns
            z-40, över kortgriden (sökförslags-dropdownen målas annars under). */}
        {showStreak && <StreakCard className="mb-4" />}
        <div>
          <ExploreSearchRow
            key={filterKey}
            defaultQuery={searchParams.q}
            hiddenParams={hiddenSearchParams}
            sortOptions={sortOptionList}
            currentSort={currentSort}
            defaultSort={SORT_OPTIONS[0].value}
          />
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* Ingen sticky/max-h längre (ägarbeslut 2026-08-11): panelen är hela
              sin egen höjd och scrollar med sidan — ingen egen rullningslist. */}
          <aside className="space-y-4 self-start">
            <ExploreFilterPanel
              gameChoice={gameChoice}
              categories={panelCategories}
              sets={panelSets}
              retailers={panelRetailers}
              languages={languageOptions}
              total={result.total}
            />
            {/* Sociala kanaler under filtren (ägarbeslut 2026-08-11: hellre
                här än i sidfoten som nästan ingen ser). */}
            <JoinUsCard />
          </aside>
          {/* scroll-mt: "Visa N produkter"-knappen scrollar hit — landa under
              den sticky headern, inte bakom den. */}
          <section id="explore-results" className="scroll-mt-24">
            {setSummary && <div className="mb-4">{setHero()}</div>}
            {/* Telefonens snabbrad och antalsrad även här (ägaren 2026-12-01). Sidofältet
                står kvar — båda skriver samma URL-parametrar. */}
            <ExploreQuickRow
              gameChoice={gameChoice}
              categories={categoryOptions}
              sets={panelSets}
              languages={languageOptions}
              total={result.total}
            />
            <ExploreActiveChips
              categories={panelCategories}
              sets={panelSets}
              retailers={panelRetailers}
              languages={languageOptions}
              total={result.total}
              sortLabel={sortOptionList.find((o) => o.value === currentSort)?.label}
            />
            {feed}
          </section>
        </div>
      </div>
    </div>
  );
}
