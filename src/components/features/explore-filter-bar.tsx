"use client";

import { withOpCode } from "@/lib/one-piece-listing";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { cn } from "@/lib/utils";
import { countQuery, type CountSelection } from "@/lib/explore-count-query";
import { isSealedCategory } from "@/lib/product-category";
import { InstantResults, SearchRecents, type InstantKind } from "@/components/features/explore-instant-search";
import { rememberSearch } from "@/lib/search-history";
import { onProductOverlayOpen, registerFullscreenHost } from "@/lib/product-overlay-open";
import { SafeImage } from "@/components/ui/safe-image";
import { SetNameTile } from "@/components/features/set-name-tile";
import { isRealSetLogo } from "@/lib/set-logo";
import { isSetListed } from "@/lib/set-listing";
import { eraRank, setEra, type Era } from "@/lib/set-era";
import { useOwnedSets } from "@/lib/owned-sets";
import {
  ExploreSheet,
  ExploreSheetLabel,
  ExploreSheetNavRow,
  ExploreSheetOption,
} from "@/components/features/explore-sheet";
import { SheetV2Primary, sheetV2Pick } from "@/components/features/sheet-v2-parts";
import type { Game } from "@prisma/client";
import { DEFAULT_GAME, GAMES, GAME_LABEL, GAME_LOGO, gameFromParam, gameHasLanguageChoice, gameParam, GAME_STORAGE_KEY, rememberGame } from "@/lib/game";
import { IconCheck, IconChevronDown, IconSearch, IconSliders, IconX } from "@/components/ui/icons";

export interface FilterSet {
  id: string;
  name: string;
  logoUrl: string | null;
  series: string;
  /** "EN" | "JP" — styr vilken flik setet ligger under i set-arket. */
  language: string;
  /** Era + listning (lib/set-era, lib/set-listing). Datum som sträng efter cachen. */
  releaseDate?: Date | string | null;
  externalId?: string | null;
  /** Framstegets nämnare (tryckningar, annars kort). null = okänt. */
  total?: number | null;
  /** One Piece (2026-11-10): grupperas på settyp ur koden i stället för Pokémon-era. */
  game?: string | null;
  code?: string | null;
}

export interface FilterOption {
  value: string;
  label: string;
}

/** Rå URL-state (svenska parameternamn — samma som /produkter läser server-sida). */
export interface ExploreSearchParams {
  q?: string;
  kategori?: string;
  set?: string;
  butik?: string;
  minPris?: string;
  maxPris?: string;
  lager?: string;
  sprak?: string;
  /** Kortspelet ("one-piece"); saknas ⇒ Pokémon (src/lib/game.ts). */
  spel?: string;
  sortera?: string;
  sida?: string;
}

interface ExploreFilterBarProps {
  searchParams: ExploreSearchParams;
  sets: FilterSet[];
  retailers: FilterOption[];
  categories: FilterOption[];
  languages: FilterOption[];
  /** value = URL-värde för ?sortera, label = översatt etikett. Index 0 = default. */
  sortOptions: FilterOption[];
  /** Antal träffar för de filter som FAKTISKT är applicerade (server-sanning). */
  total: number;
  /**
   * Visa spelväljaren (One Piece, 2026-11-10). Grindad av `FEATURE_ONE_PIECE_PUBLIC` via
   * feature-preview tills lanseringen — av ⇒ raden ser ut exakt som före One Piece.
   */
  gameChoice?: boolean;
}

/**
 * Reglagets topp. Taket är BARA reglagets räckvidd, inte katalogens: `max = null`
 * betyder inget tak alls (dyra singlar ligger långt över 5 000 kr), och skriver
 * man in ett eget värde i Till-fältet får det gärna vara högre än taket — då
 * ligger handtaget i topp medan siffran gäller.
 */
const PRICE_MAX = 5000;
const PRICE_STEP = 50;

/** null = inget tak. */
type MaxKr = number | null;

const PRICE_SHORTCUTS: [number, MaxKr][] = [
  [0, null],
  [0, 200],
  [200, 500],
  [500, 1000],
  [1000, null],
];

type SheetKind = "sort" | "set" | "price" | "more" | "lang" | "game";

/** Urval som ska räknas — URL-statet med de val man håller på att göra inbakade. */
type PendingSelection = ExploreSearchParams & CountSelection;

/**
 * Antalet träffar för det man håller på att välja, INNAN man tryckt på knappen.
 * Knappen visade förut antalet för de redan applicerade filtren, så man kryssade i
 * "Elite Trainer Box" och fick ändå läsa "22 233 produkter" — man valde i blindo.
 *
 * FÖRDRÖJT MED FLIT (`DEBOUNCE_MS`): ett drag i prisreglaget ändrar värdet dussintals
 * gånger, och en COUNT per pixel mot Neon är precis den kostnaden vi undvek när
 * filtret byggdes. Nu blir ett drag ETT anrop när handen stannar. Föregående anrop
 * avbryts (AbortController) så ett långsamt svar aldrig skriver över ett nyare.
 * Faller tillbaka på serverns applicerade `total` tills första svaret kommit.
 */
const COUNT_DEBOUNCE_MS = 280;

function usePendingCount(open: boolean, selection: PendingSelection, fallback: number): number {
  const [count, setCount] = useState<number | null>(null);
  const query = countQuery(selection);

  useEffect(() => {
    if (!open) {
      setCount(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/count?${query}`, { signal: ctrl.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { count?: number };
        if (typeof data.count === "number") setCount(data.count);
      } catch {
        // Avbrutet eller nätverksfel → behåll siffran vi redan visar.
      }
    }, COUNT_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, query]);

  return count ?? fallback;
}

function krLabel(kr: number): string {
  return `${kr.toLocaleString("sv-SE")} kr`;
}

/**
 * Utforska-filtren på mobil: sökfältet med "Sortera och filtrera" i högerkanten och
 * en chip-rad Set · Kort · Förseglat under (designpasset 2026-10-25 — färre val,
 * resten bakom ikonen). Ett tryck i fältet öppnar sökläget (senaste sökningar →
 * direktträffar, se explore-instant-search.tsx).
 *
 * Filtren lever i URL:en (samma parametrar som desktop-sidofältet skickar), så en
 * delad länk bär hela vyn och serverns `total` alltid stämmer med det som visas.
 */
export function ExploreFilterBar({
  searchParams,
  sets,
  retailers,
  categories,
  languages,
  sortOptions,
  total,
  gameChoice = false,
}: ExploreFilterBarProps) {
  const t = useTranslations("Products");
  const router = useRouter();
  const [sheet, setSheet] = useState<SheetKind | null>(null);

  const defaultSort = sortOptions[0]?.value ?? "popular";
  const sort = sortOptions.some((o) => o.value === searchParams.sortera)
    ? (searchParams.sortera as string)
    : defaultSort;
  const sortActive = sort !== defaultSort;

  /**
   * KORT · FÖRSEGLAT (designpasset 2026-10-25): två ömsesidigt uteslutande chips som
   * skriver samma `kategori`-parameter som "Mer"-arket — inga nya URL-parametrar, så
   * delade länkar och bakåtknappen fungerar som förut. Förseglat = hela sealed-knippet
   * (samma expansion som "Alla sealed"). En annan kategorilista (t.ex. bara ETB) är
   * ett filter bakom ikonen och tänder ingen av dem.
   */
  const sealedValues = useMemo(
    () => categories.map((c) => c.value).filter(isSealedCategory),
    [categories]
  );
  const kindOf = (kategori: string | undefined): InstantKind => {
    const list = csvList(kategori);
    if (list.length === 1 && list[0] === "SINGLE_CARD") return "cards";
    if (
      sealedValues.length > 0 &&
      list.length === sealedValues.length &&
      sealedValues.every((v) => list.includes(v))
    )
      return "sealed";
    return null;
  };
  const kindParam = (kind: InstantKind): string | undefined =>
    kind === "cards" ? "SINGLE_CARD" : kind === "sealed" ? sealedValues.join(",") : undefined;

  /**
   * SÖKLÄGET: ett tryck i fältet gör raden till en helskärmsvy (senaste sökningar →
   * direktträffar). Chipsen ändrar då ett LOKALT urval som gäller träffarna och följer
   * med när man visar alla — en navigering per tryck hade monterat om formuläret
   * (key={filterKey}) och tagit fokus och tangentbord med sig.
   */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState(searchParams.q ?? "");
  const [localKind, setLocalKind] = useState<InstantKind>(() => kindOf(searchParams.kategori));
  const [localSets, setLocalSets] = useState<string[]>(() => csvList(searchParams.set));
  const [localLang, setLocalLang] = useState<string | null>(() => langOf(searchParams.sprak));
  // Antalet träffar i direktsöket — visas på flikraden medan man skriver.
  const [instantTotal, setInstantTotal] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const urlKind = kindOf(searchParams.kategori);
  const urlKategori = searchParams.kategori;
  // Sökläget ritar det lokala urvalet; annars är URL:en sanningen.
  const shownKind = searching ? localKind : urlKind;
  const activeSetIds = searching ? localSets : csvList(searchParams.set);
  const urlLang = langOf(searchParams.sprak);
  const shownLang = searching ? localLang : urlLang;
  // Kortspelet (2026-11-10): URL:en är sanningen, default Pokémon.
  const game = gameFromParam(searchParams.spel);
  const spel = gameParam(game);

  // Logotypen i chipet bara vid ETT set — flera logotyper får inte plats.
  const soleActiveSet = activeSetIds.length === 1 ? (sets.find((s) => s.id === activeSetIds[0]) ?? null) : null;
  const activeSetLabel =
    activeSetIds.length === 0
      ? null
      : activeSetIds.length === 1
        ? (sets.find((s) => s.id === activeSetIds[0])?.name ?? t("set"))
        : t("setsSelected", { count: activeSetIds.length });

  const minKr = parseKr(searchParams.minPris) ?? 0;
  const maxKr: MaxKr = parseKr(searchParams.maxPris);
  const priceActive = minKr > 0 || maxKr !== null;
  // "I lager"-chipet är borttaget (ägarbeslut 2026-10-25); en gammal länk med
  // ?lager=1 gäller fortfarande och syns som ett aktivt filter bakom ikonen.
  const inStock = searchParams.lager === "1";
  // "I lager utan Cardmarket" (?lager=butik, användarönskemål 2026-11-05): en egen flik
  // i raden — döljer varor som bara finns i lager på Cardmarket.
  const noCardmarket = searchParams.lager === "butik";

  // Kategorier som inte är exakt Kort/Förseglat räknas som "Mer"-filter.
  const otherKategori = urlKind === null ? csvList(urlKategori).length : 0;
  // Språket har en egen flik i raden sedan 2026-10-25; bara butik + övriga kategorier räknas här.
  const moreCount = otherKategori + csvList(searchParams.butik).length + (urlLang === null ? csvList(searchParams.sprak).length : 0);
  const filterActive = sortActive || priceActive || inStock || noCardmarket || moreCount > 0;

  /** Nästa URL. `sida` nollställs alltid — sida 3 av ett annat filter är inte sida 3. */
  function hrefFor(patch: Partial<Record<keyof ExploreSearchParams, string | undefined>>): string {
    const next: ExploreSearchParams = { ...searchParams, ...patch, sida: undefined };
    const usp = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) {
      if (value !== undefined && value !== "") usp.set(key, value);
    }
    const qs = usp.toString();
    return qs ? `/produkter?${qs}` : "/produkter";
  }

  function pushParams(patch: Partial<Record<keyof ExploreSearchParams, string | undefined>>) {
    router.push(hrefFor(patch));
  }

  /** URL:en ett spelbyte leder till — samma i väljaren och i förladdningen nedan. */
  const gameHref = (g: Game) => hrefFor({ spel: gameParam(g) ?? undefined, set: undefined, sprak: undefined });

  // FÖRLADDA DET ANDRA SPELET NÄR VÄLJAREN ÖPPNAS (2026-11-12, ägaren: "första bytet till One
  // Piece är lite långsamt"). /produkter är dynamisk, så ett byte är en hel serverrendering —
  // och One Piece-cacharna är oftare kalla än Pokémons. Arket är öppet någon sekund innan
  // trycket; hela sidan hämtas under tiden och bytet blir omedelbart (klientcachen 30 s).
  useEffect(() => {
    if (sheet !== "game" || !gameChoice) return;
    for (const g of GAMES) {
      if (g !== game) router.prefetch(gameHref(g), { kind: PrefetchKind.FULL });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet]);

  function chooseKind(kind: InstantKind) {
    if (searching) setLocalKind(kind);
    else pushParams({ kategori: kindParam(kind) });
  }

  /**
   * Byt kortspel. Set och språk hör till det förra spelet och nollställs; kategori, lager
   * och sortering följer med. Valet minns på enheten (se effekten nedan).
   */
  function chooseGame(next: Game) {
    setSheet(null);
    rememberGame(next);
    if (next === game) return;
    setLocalSets([]);
    setLocalLang(null);
    router.push(gameHref(next));
  }

  // Minns valet: en BAR /produkter (inga filter alls) öppnar enhetens senaste spel. Bara när
  // URL:en är helt tom — en länk med ett Pokémon-set eller en sökning ska aldrig få ett annat spel.
  useEffect(() => {
    if (!gameChoice || Object.values(searchParams).some(Boolean)) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(GAME_STORAGE_KEY);
    } catch {
      return;
    }
    const remembered = stored ? gameFromParam(stored) : DEFAULT_GAME;
    if (remembered !== DEFAULT_GAME) router.replace(`/produkter?spel=${gameParam(remembered)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function chooseLang(lang: string | null) {
    setSheet(null);
    if (searching) setLocalLang(lang);
    else pushParams({ sprak: lang ?? undefined });
  }

  /** Lokalt urval i sökläget → kategori-/set-/språkparametrarna (övriga filter följer med som de är). */
  function searchPatch(q: string) {
    return {
      q: q.trim() || undefined,
      kategori: localKind !== urlKind ? kindParam(localKind) : urlKategori,
      set: localSets.length > 0 ? localSets.join(",") : undefined,
      sprak: localLang !== urlLang ? (localLang ?? undefined) : searchParams.sprak,
    };
  }

  function submitSearch(q: string) {
    if (q.trim().length >= 2) rememberSearch(q);
    inputRef.current?.blur();
    pushParams(searchPatch(q));
  }

  function enterSearch() {
    if (searching) return;
    setLocalKind(urlKind);
    setLocalSets(csvList(searchParams.set));
    setLocalLang(urlLang);
    setSearching(true);
  }

  function cancelSearch() {
    setQuery(searchParams.q ?? "");
    setSearching(false);
    inputRef.current?.blur();
  }

  // Medan sökläget är uppe: produkt-overlayn lyfts över det (samma mekanism som
  // skannern), sidan bakom står still, och en öppnad träff räknas som en sökning.
  useEffect(() => {
    if (!searching) return;
    const release = registerFullscreenHost();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const off = onProductOverlayOpen(() => {
      const q = inputRef.current?.value ?? "";
      if (q.trim().length >= 2) rememberSearch(q);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelSearch();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      release();
      off();
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching]);

  const priceLabel = !priceActive
    ? t("priceShort")
    : maxKr === null
      ? `${minKr.toLocaleString("sv-SE")}+ kr`
      : minKr > 0
        ? `${minKr.toLocaleString("sv-SE")}–${maxKr.toLocaleString("sv-SE")} kr`
        : `≤ ${krLabel(maxKr)}`;

  /**
   * FILTERRADEN (stil 2, ägarbeslut 2026-10-25; nya utseendet 2026-12-01): ord med en tunn
   * turkos linje under det valda — kortspel · Förseglat · Singlar · I lager (utan Cardmarket) ·
   * Språk · Set — och antalsraden under. Språk och kortspel glider upp som ark, Set öppnar setarket.
   * "Allt" är BORTTAGET (ägarbeslut 2026-11-05, för att ge lagerfliken plats): ett andra
   * tryck på Förseglat/Singlar stänger av filtret. Lagerfliken visas inte i sökläget —
   * direktsöket filtrerar inte på lager, och en flik som inte påverkar träffarna ljuger.
   */
  const tabItems: ExploreTab[] = [
    // Spelväljaren FÖRST (ägarbeslut 2026-11-10): visar det valda spelet, aldrig ordet "Spel".
    // Spelets logga i stället för namnet (ägarbeslut 2026-11-11); namnet är alt-text.
    ...(gameChoice
      ? [{ key: "game", label: GAME_LABEL[game], active: false, menu: true, image: GAME_LOGO[game], onClick: () => setSheet("game") }]
      : []),
    { key: "sealed", label: t("chipSealed"), active: shownKind === "sealed", onClick: () => chooseKind(shownKind === "sealed" ? null : "sealed") },
    { key: "cards", label: t("chipSingles"), active: shownKind === "cards", onClick: () => chooseKind(shownKind === "cards" ? null : "cards") },
    ...(searching
      ? []
      : [{
          key: "stock",
          label: t("chipInStockNoCardmarket"),
          active: noCardmarket,
          onClick: () => pushParams({ lager: noCardmarket ? undefined : "butik" }),
        }]),
    // Språk bara där spelet finns på flera språk — One Piece är bara engelska (ägarbeslut 2026-11-10).
    ...(gameHasLanguageChoice(game)
      ? [{ key: "lang", label: shownLang ?? t("language"), active: shownLang !== null, menu: true, onClick: () => setSheet("lang") }]
      : []),
    // Setfiltret: det valda setets namn (kapat) som ett aktivt ord; logotypen bara vid ETT set.
    {
      key: "set",
      label: activeSetLabel ?? t("set"),
      active: activeSetLabel !== null,
      menu: true,
      logo: soleActiveSet?.logoUrl ?? null,
      onClick: () => setSheet("set"),
    },
  ];
  // Raden går kant till kant (sidans luft är 10 px, se ui-shell.md) och rullar i sidled.
  const chips = <ExploreTabRow tabs={tabItems} className="-mx-2.5 mt-1.5 px-2.5" />;

  // ANTALSRADEN (skissen: "2 297 produkter · Bäst matchning"): serverns träffantal för de
  // applicerade filtren + den valda sorteringen. I sökläget: direktsökets antal medan man skriver.
  const sortLabel = sortOptions.find((o) => o.value === sort)?.label ?? null;
  const countLine = searching
    ? query.trim().length >= 2 && instantTotal !== null
      ? t("resultCount", { count: instantTotal })
      : null
    : [t("resultCount", { count: total }), sortLabel].filter(Boolean).join(" · ");

  return (
    <div
      className={cn(
        searching
          ? // Helskärm OVANPÅ sidhuvudet (z-40) och flikarna; overlayn lyfts till z-70.
            "fixed inset-0 z-[45] flex flex-col bg-surface px-2.5 pt-[calc(env(safe-area-inset-top)+0.5rem)]"
          : undefined
      )}
    >
      {/* Dolda fält: Enter utan JS skickar formuläret — utan dem tappas aktiva filter. */}
      <HiddenFilters
        searchParams={
          searching
            ? { ...searchParams, ...searchPatch(query), q: undefined }
            : searchParams
        }
      />

      {/* SÖKFÄLTET ÄR SIDANS ÖVERKANT på telefon (ägarbeslut 2026-11-27: inget sidhuvud —
          "just a long search bar"): en rundad glasplatta, 50 px, förstoringsglas till
          vänster och "Sortera och filtrera" inuti till höger.
          ⛔ Samma fält-nod i båda lägena — bara klasserna byts. Byts noden tappar
          iOS fokus och tangentbordet stängs mitt i trycket. */}
      <div className="flex items-center gap-2">
        <div className="flex h-[50px] min-w-0 flex-1 items-center gap-2.5 rounded-full border border-ink/[0.12] bg-ink/[0.07] pl-4 pr-1.5 transition-colors focus-within:border-ink/30">
          <IconSearch size={20} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            name="q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={enterSearch}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitSearch(query);
              }
            }}
            placeholder={game === "ONE_PIECE" ? t("mobileSearchPlaceholderOnePiece") : t("mobileSearchPlaceholder")}
            aria-label={game === "ONE_PIECE" ? t("mobileSearchPlaceholderOnePiece") : t("mobileSearchPlaceholder")}
            autoComplete="off"
            enterKeyHint="search"
            // 16 px: under det zoomar iOS in sidan när fältet får fokus.
            className="h-11 w-full min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-ink-faint focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
          {searching && query.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={t("clearSearch")}
              className="grid h-10 w-10 shrink-0 place-items-center"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-ink/25 text-surface">
                <IconX size={12} strokeWidth={3} />
              </span>
            </button>
          ) : !searching ? (
            <button
              type="button"
              onClick={() => setSheet("sort")}
              aria-label={t("sortAndFilter")}
              // Bara ikonen — ingen platta bakom. Aktiva filter/sortering syns på FÄRGEN.
              className={cn(
                "grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors",
                filterActive ? "text-holo-cyan" : "text-ink/80"
              )}
            >
              <IconSliders size={20} strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
        {searching && (
          <button
            type="button"
            onClick={cancelSearch}
            className="h-11 shrink-0 px-1.5 text-[15px] font-semibold text-ink"
          >
            {t("cancelSearch")}
          </button>
        )}
      </div>

      {chips}

      {/* Ingen antalsrad under snabbraden längre (ägaren 2026-12-02: "N produkter · Bäst matchning"
          bort). Kvar bara i SÖKLÄGET, där talet är svaret på det man skriver — höjden står då
          kvar, så träffarna hoppar inte när talet kommer. */}
      {searching ? (
        <p className="flex h-[34px] shrink-0 items-center px-1.5 text-[13px] tabular-nums text-ink-muted" aria-live="polite">
          {countLine}
        </p>
      ) : (
        <div aria-hidden className="h-2.5 shrink-0" />
      )}

      {searching && (
        // Ett svep i träffarna fäller tangentbordet (ägaren 2026-10-26); sökläget står kvar
        // och ett tryck i fältet tar fram det igen.
        <div
          className="-mx-2.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5"
          onTouchMove={() => {
            if (document.activeElement === inputRef.current) inputRef.current?.blur();
          }}
        >
          {query.trim().length >= 2 ? (
            <InstantResults
              query={query}
              kind={localKind}
              setIds={localSets}
              lang={localLang}
              game={spel}
              onTotal={setInstantTotal}
              onShowAll={() => submitSearch(query)}
            />
          ) : (
            <SearchRecents
              onPick={(q) => {
                setQuery(q);
                rememberSearch(q);
              }}
            />
          )}
        </div>
      )}

      {/* SORTERA OCH FILTRERA: ikonen i fältet. Pris och "Mer" (språk, butik,
          kategori) bor här sedan chip-raden krympte till Set · Kort · Förseglat. */}
      <Sheet
        open={sheet === "sort"}
        title={t("sortAndFilter")}
        onClose={() => setSheet(null)}
        onClear={
          filterActive
            ? () => {
                pushParams({
                  sortera: undefined,
                  minPris: undefined,
                  maxPris: undefined,
                  lager: undefined,
                  butik: undefined,
                  sprak: undefined,
                  kategori: urlKind !== null ? urlKategori : undefined,
                });
                setSheet(null);
              }
            : undefined
        }
        cta={t("resultCount", { count: total })}
      >
        <ExploreSheetLabel className="mt-1.5">{t("filterSection")}</ExploreSheetLabel>
        <div className="flex flex-col">
          <ExploreSheetNavRow
            label={t("priceShort")}
            value={priceActive ? priceLabel : t("all")}
            active={priceActive}
            onClick={() => setSheet("price")}
          />
          <ExploreSheetNavRow
            label={t("moreFiltersLong")}
            value={moreCount > 0 ? String(moreCount) : t("all")}
            active={moreCount > 0}
            onClick={() => setSheet("more")}
          />
          {inStock && (
            <ExploreSheetNavRow
              label={t("inStockShort")}
              value={t("on")}
              active
              clear
              onClick={() => {
                pushParams({ lager: undefined });
                setSheet(null);
              }}
            />
          )}
        </div>
        <ExploreSheetLabel className="mt-5">{t("sortBy")}</ExploreSheetLabel>
        <div className="flex flex-col" role="menu">
          {sortOptions.map((o) => (
            <ExploreSheetOption
              key={o.value}
              selected={o.value === sort}
              onClick={() => {
                pushParams({ sortera: o.value === defaultSort ? undefined : o.value });
                setSheet(null);
              }}
            >
              {o.label}
            </ExploreSheetOption>
          ))}
        </div>
        {/* Rankningstransparens (EU:s Omnibus-regler): förklaringen av "Bäst
            matchning" ska gå att nå därifrån rangordningen visas — inte bara
            ligga i villkoren. Nedtonad (ägarbeslut 2026-08-09) men ALDRIG
            borttagen. */}
        <Link
          href="/om#ranking"
          className="mt-2 block py-1.5 text-xs text-ink-faint underline-offset-2 hover:text-ink-muted hover:underline"
        >
          {t("howWeRank")}
        </Link>
      </Sheet>

      {/* Kortspelet — spelens loggor på höga rader; ett tryck väljer och stänger. */}
      <ExploreSheet open={sheet === "game"} title={t("game")} onClose={() => setSheet(null)} closeLabel={t("closeSheet")}>
        <div className="flex flex-col" role="menu">
          {GAMES.map((g) => (
            <ExploreSheetOption key={g} tall selected={game === g} label={GAME_LABEL[g]} onClick={() => chooseGame(g)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={GAME_LOGO[g]} alt="" className="block h-8 w-[120px] object-contain object-left" />
            </ExploreSheetOption>
          ))}
        </div>
      </ExploreSheet>

      {/* Samma rader som sorteringen i filterarket — ett tryck väljer och stänger. */}
      <ExploreSheet open={sheet === "lang"} title={t("language")} onClose={() => setSheet(null)} closeLabel={t("closeSheet")}>
        <div className="flex flex-col" role="menu">
          {[{ value: null as string | null, label: t("allLanguages") }, ...languages].map((l) => (
            <ExploreSheetOption key={l.value ?? "all"} selected={shownLang === l.value} onClick={() => chooseLang(l.value)}>
              {l.label}
            </ExploreSheetOption>
          ))}
        </div>
      </ExploreSheet>

      <SetSheet
        open={sheet === "set"}
        sets={sets}
        activeSetIds={activeSetIds}
        baseSelection={{ ...searchParams, set: undefined }}
        total={total}
        onClose={() => setSheet(null)}
        onApply={(ids) => {
          if (searching) setLocalSets(ids);
          else pushParams({ set: ids.length > 0 ? ids.join(",") : undefined });
          setSheet(null);
        }}
        initialLang={searchParams.sprak === "JP" ? "JP" : searchParams.sprak === "EN" ? "EN" : undefined}
      />

      <PriceSheet
        open={sheet === "price"}
        searchParams={searchParams}
        minKr={minKr}
        maxKr={maxKr}
        total={total}
        onClose={() => setSheet(null)}
        onApply={(rawMin, rawMax) => {
          // Reglagen får passera varandra (att låta handtaget tvärstanna kändes
          // trasigt) — här rättas ordningen i stället.
          const lo = rawMax !== null && rawMax < rawMin ? rawMax : rawMin;
          const hi = rawMax !== null && rawMax < rawMin ? rawMin : rawMax;
          pushParams({
            minPris: lo > 0 ? String(lo) : undefined,
            maxPris: hi !== null ? String(hi) : undefined,
          });
          setSheet(null);
        }}
      />

      <MoreSheet
        open={sheet === "more"}
        searchParams={searchParams}
        categories={categories}
        retailers={retailers}
        languages={languages}
        total={total}
        onClose={() => setSheet(null)}
        onApply={(patch) => {
          pushParams(patch);
          setSheet(null);
        }}
      />
    </div>
  );
}

/* ────────────────────────── Snabbraden ────────────────────────── */

export interface ExploreTab {
  key: string;
  label: string;
  active: boolean;
  /** Öppnar ett ark (▾) i stället för att slå av/på ett filter. */
  menu?: boolean;
  /** Bild i stället för ordet (kortspelets logga); `label` blir alt-text. */
  image?: string;
  /** Liten logotyp före ordet (det valda setet). */
  logo?: string | null;
  onClick: () => void;
}

/**
 * Snabbraden under sökfältet (nya utseendet 2026-12-01): rena ord — det valda vitt med en
 * tunn turkos linje under ordet, övriga grå. Rullar i sidled; kanten där det finns mer att
 * se tonas ut (bara då — en rad som ryms har ingen toning). Delas av telefonen
 * (`ExploreFilterBar`) och bred skärm (`ExploreQuickRow` i explore-filter-panel.tsx).
 */
export function ExploreTabRow({ tabs, className }: { tabs: ExploreTab[]; className?: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  // Radens innehåll (ett valt set byter ordet mot setets namn) — mät om när det ändras.
  const shape = tabs.map((tab) => `${tab.key}:${tab.label}:${tab.active ? 1 : 0}`).join("|");

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      const max = el.scrollWidth - el.clientWidth;
      const next = { left: el.scrollLeft > 2, right: el.scrollLeft < max - 2 };
      setFade((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
    };
    // Ett valt ark-filter (setets namn) som hamnat utanför kanten rullas in — annars
    // syns det inte att filtret är på.
    const chosen = el.querySelector<HTMLElement>('[data-tab-chosen="true"]');
    if (chosen) {
      const overflow = chosen.offsetLeft + chosen.offsetWidth - (el.scrollLeft + el.clientWidth);
      if (overflow > 0) el.scrollLeft += overflow + 12;
    }
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      ro?.disconnect();
    };
  }, [shape]);

  const mask =
    fade.left || fade.right
      ? `linear-gradient(to right, transparent 0, black ${fade.left ? 28 : 0}px, black calc(100% - ${fade.right ? 28 : 0}px), transparent 100%)`
      : undefined;

  return (
    <div className={cn("border-b border-ink/[0.08]", className)}>
      <div
        ref={scrollRef}
        // gap 10 px: kortspel + Språk + Set ska rymmas på en 390 px-telefon utan svep
        // (ägaren 2026-12-01: setfiltret får inte ligga utanför kanten). Samma tal som rutnätets gap.
        className="relative flex items-center gap-2.5 overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:gap-6"
        style={{ touchAction: "pan-x pan-y", maskImage: mask, WebkitMaskImage: mask }}
      >
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={tab.onClick}
            data-tab={tab.key}
            data-tab-chosen={tab.menu && tab.active ? "true" : undefined}
            aria-pressed={tab.menu ? undefined : tab.active}
            aria-haspopup={tab.menu ? "dialog" : undefined}
            className={cn(
              "flex h-11 shrink-0 items-center gap-1 text-sm font-semibold outline-none transition-colors focus-visible:text-holo-cyan lg:text-[15px]",
              // Hovringen bara på bred skärm: på telefon ligger den kvar efter ett tryck och
              // ett avstängt ord hade sett valt ut.
              tab.active || tab.image ? "text-ink" : "text-ink-muted lg:hover:text-ink"
            )}
          >
            {tab.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tab.image} alt={tab.label} className="h-[22px] w-auto max-w-[5.5rem] shrink-0 object-contain" />
            ) : (
              // Linjen sitter under ORDET (2 px, 6 px luft) — 8 px överst väger upp den.
              <span
                className={cn(
                  "flex max-w-[8.5rem] items-center gap-1.5 border-b-2 pb-1.5 pt-2",
                  tab.active ? "border-holo-cyan" : "border-transparent"
                )}
              >
                {tab.logo && (
                  <SafeImage src={tab.logo} alt="" className="h-3.5 w-6 shrink-0 object-contain" fallback={<></>} />
                )}
                <span className="truncate">{tab.label}</span>
              </span>
            )}
            {tab.menu && <IconChevronDown size={12} strokeWidth={2.6} className="shrink-0" />}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ──────────────────────────── Sheet ───────────────────────────── */

function Sheet({
  open,
  title,
  onClose,
  onClear,
  cta,
  onCta,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  onClear?: () => void;
  /** Text efter "Visa " på bekräfta-knappen. */
  cta: string;
  onCta?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("Products");
  // Skalet bor i explore-sheet.tsx (telefon: appens bottenark med tangentbordslyft och
  // svep nedåt; bred skärm: panelen till höger). Här återstår bara filtrens EGNA copy:
  // "Rensa" vid rubriken och den vita knappen "Visa N produkter".
  return (
    <ExploreSheet
      open={open}
      title={title}
      onClose={onClose}
      closeLabel={t("closeSheet")}
      action={onClear ? { label: t("clear"), onClick: onClear } : undefined}
      footer={<SheetV2Primary onClick={onCta ?? onClose}>{t("showResults", { results: cta })}</SheetV2Primary>}
    >
      {children}
    </ExploreSheet>
  );
}

/* ────────────────────────── Set-sheet ─────────────────────────── */

/**
 * Exporterad sedan 2026-08-11: desktop-sidofältets "Bläddra bland alla set"
 * öppnar SAMMA ark (ägarbeslut — set väljs med logotypbrickor grupperade på
 * serie, en implementation). Sedan 2026-12-01 är arket en panel till höger på
 * bred skärm (ägaren: samma som Utforskas övriga ark) — lika brett som telefonens
 * ark, alltså tre rutor i bredd överallt.
 */
export function SetSheet({
  open,
  sets,
  activeSetIds,
  baseSelection,
  total,
  onClose,
  onApply,
  initialLang,
}: {
  open: boolean;
  sets: FilterSet[];
  /** Applicerade set ur URL:en. FLERVAL sedan 2026-09-28 (`?set=a,b`). */
  activeSetIds: string[];
  /** Övriga applicerade filter — knappens antal räknas på dem + setvalet. */
  baseSelection: CountSelection;
  total: number;
  onClose: () => void;
  /** Tom lista = inget setfilter. */
  onApply: (ids: string[]) => void;
  /** Språkfiltrets val — arket öppnar på DEN fliken (ägaren 2026-09-17). Utan: EN. */
  initialLang?: "EN" | "JP";
}) {
  const t = useTranslations("Products");
  // Japanska set finns bara när vi säljer något ur dem (jp-set-label.ts) — saknas
  // de helt visas ingen flikrad alls, så EN-katalogen ser ut precis som förut.
  // Samma urval som /sets: däck/kit-set listas inte (lib/set-listing.ts) — utom de som redan är valda.
  const shownSets = useMemo(
    () => sets.filter((s) => activeSetIds.includes(s.id) || isSetListed({ name: s.name, language: s.language, externalId: s.externalId ?? null, releaseDate: s.releaseDate ?? null })),
    [sets, activeSetIds]
  );
  const jpSets = useMemo(() => shownSets.filter((s) => s.language === "JP"), [shownSets]);
  const enSets = useMemo(() => shownSets.filter((s) => s.language !== "JP"), [shownSets]);
  const { loggedIn, owned } = useOwnedSets();
  const [lang, setLang] = useState<"EN" | "JP">("EN");
  // FLERVAL (ägaren 2026-09-28): brickorna kryssas i och ur lokalt, knappen
  // applicerar — samma mönster som "Fler filter". Förut applicerade ett tryck
  // direkt och stängde arket, så det gick bara att välja ett set.
  const [picked, setPicked] = useState<string[]>(activeSetIds);
  const activeKey = activeSetIds.join(",");
  useEffect(() => {
    if (open) setPicked(activeKey ? activeKey.split(",") : []);
  }, [open, activeKey]);
  const pendingCount = usePendingCount(open, { ...baseSelection, set: picked.join(",") || undefined }, total);
  // Öppnar man arket med bara japanska set valda ska man landa på DERAS flik —
  // annars ser det ut som att valet försvunnit.
  const activeIsJp =
    activeSetIds.length > 0 && activeSetIds.every((id) => jpSets.some((s) => s.id === id));
  useEffect(() => {
    if (open) setLang(activeIsJp ? "JP" : (initialLang ?? "EN"));
  }, [open, activeIsJp, initialLang]);

  // EN rubrik per SERIE — inte en per löpande grupp. Listan kommer sorterad på
  // releaseDate (nyast först), och promo-/POP-set ligger inklämda mitt bland
  // huvudserierna (SWSH Black Star Promos 2022-08-03 hamnar mellan två Sword &
  // Shield-set). Den gamla logiken bröt en ny rubrik vid varje sådant hopp:
  // 65 rubriker för 17 serier, och "Sword & Shield" dök upp nio gånger — det såg
  // ut som om seten låg i fel serie. Map:en slår ihop dem i stället.
  // Serieordningen = där seriens NYASTE set ligger (först sedd), och inuti varje
  // serie står nyast först — samma ordning som /sets-sidan bygger.
  // Rubrik per ERA (lib/set-era.ts) — samma som /sets. Nyast era först, "Other" sist.
  const groupBySeries = (items: FilterSet[]) => {
    const byEra = new Map<Era, FilterSet[]>();
    for (const s of items) {
      const era = setEra({ name: s.name, language: s.language, series: s.series, releaseDate: s.releaseDate ?? null, game: s.game, code: s.code });
      const list = byEra.get(era);
      if (list) list.push(s);
      else byEra.set(era, [s]);
    }
    return [...byEra]
      .sort((a, b) => eraRank(a[0]) - eraRank(b[0]))
      .map(([era, group]) => ({ era, series: era === "Other" ? t("setEraOther") : era, items: group }));
  };
  const grouped = groupBySeries(enSets);
  // Japanska set grupperas på SAMMA sätt: serien kommer från TCGdex och skrivs med
  // den latinska eran ("Scarlet & Violet"), så rubrikerna läser likadant i båda
  // flikarna. Set vars era vi inte kunnat styrka ligger i "Other" — och eftersom
  // listan är sorterad på releaseDate (nulls sist) hamnar den gruppen sist av sig
  // själv, utan specialfall.
  const groupedJp = groupBySeries(jpSets);

  // SETRUTAN (putsad 2026-12-01, ägaren: "add it like we have today, but fix the design a bit"):
  // samma ruta som förut — logotypen, namnet, ägda/totalt för inloggade — på arkens glasyta.
  // Turkos betyder BARA "vald": ramen, den svaga fyllningen och bocken. Framsteget är vitt.
  const tile = (s: FilterSet) => {
    const selected = picked.includes(s.id);
    const mine = owned?.[s.id]?.owned ?? 0;
    const dim = loggedIn === true && owned !== null && mine === 0 && !selected;
    const logo = isRealSetLogo(s.logoUrl, s.game) ? s.logoUrl : null;
    const pct = s.total ? Math.min(100, (mine / s.total) * 100) : 0;
    const name = s.game === "ONE_PIECE" ? withOpCode(s.name, s.code) : s.name;
    return (
      <button
        key={s.id}
        type="button"
        aria-pressed={selected}
        data-set-tile={s.id}
        onClick={() => setPicked((prev) => (selected ? prev.filter((id) => id !== s.id) : [...prev, s.id]))}
        className="group flex flex-col gap-1.5 text-center outline-none"
      >
        <span
          className={cn(
            "relative flex h-[68px] w-full items-center justify-center overflow-hidden rounded-2xl border px-2.5 py-2 transition-colors group-focus-visible:border-ink/40",
            selected ? "border-holo-cyan bg-holo-cyan/10" : "border-ink/10 bg-ink/[0.06] group-hover:border-ink/25"
          )}
        >
          {logo ? (
            <SafeImage
              src={logo}
              alt=""
              className={cn("max-h-full max-w-full object-contain transition", dim && "opacity-60 saturate-[0.25]")}
              fallback={<SetNameTile name={name} compact />}
            />
          ) : (
            <SetNameTile name={name} compact className={cn(dim && "opacity-60")} />
          )}
          {/* Framstegsstapeln längst ned i rutan (inloggad som äger kort ur setet). */}
          {mine > 0 && s.total ? (
            <span className="absolute inset-x-0 bottom-0 h-[3px] bg-ink/10">
              <span className="block h-full bg-ink/70" style={{ width: pct + "%" }} />
            </span>
          ) : null}
          {selected && (
            <span className="absolute right-1.5 top-1.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-holo-cyan text-surface">
              <IconCheck size={11} strokeWidth={3.2} />
            </span>
          )}
        </span>
        <span
          className={cn(
            "line-clamp-2 text-xs font-medium leading-snug",
            selected ? "text-ink" : dim ? "text-ink-muted" : "text-ink/90"
          )}
        >
          {name}
        </span>
        {loggedIn && s.total ? (
          <span className={cn("-mt-1 text-[11px] tabular-nums", mine > 0 ? "text-ink" : "text-ink-faint")}>
            {mine}/{s.total}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <Sheet
      open={open}
      title={t("chooseSet")}
      onClose={onClose}
      onClear={picked.length > 0 ? () => setPicked([]) : undefined}
      cta={t("resultCount", { count: pendingCount })}
      onCta={() => onApply(picked)}
    >
      {/* Språkflikarna: samma ord-med-linje som snabbraden. Bara när japanska set finns. */}
      {jpSets.length > 0 && (
        <div role="tablist" className="mb-1 flex gap-6 border-b border-ink/[0.08]">
          {(["EN", "JP"] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => {
                // Fliken byter BARA listan i arket (ägaren 2026-10-16: förut applicerades
                // språkfiltret och arket stängdes, så man fick öppna det igen).
                setLang(code);
              }}
              role="tab"
              aria-selected={lang === code}
              className={cn(
                "flex h-12 items-center gap-1.5 text-[15px] font-semibold transition-colors",
                lang === code ? "text-ink" : "text-ink-muted hover:text-ink"
              )}
            >
              <span className={cn("border-b-2 pb-1.5 pt-2", lang === code ? "border-holo-cyan" : "border-transparent")}>
                {code === "EN" ? t("setLanguageEn") : t("setLanguageJp")}
              </span>
              <span className="text-xs font-medium tabular-nums text-ink-faint">{code === "EN" ? enSets.length : jpSets.length}</span>
            </button>
          ))}
        </div>
      )}

      <div className="space-y-5 pb-2 pt-3">
        {(lang === "JP" ? groupedJp : grouped).map((group) => (
          <div key={group.series}>
            <ExploreSheetLabel className="mb-2.5">{group.series}</ExploreSheetLabel>
            {/* Tre i bredd: telefonens ark och panelen till höger på bred skärm är lika breda. */}
            <div className="grid grid-cols-3 gap-2.5">{group.items.map(tile)}</div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/* ───────────────────────── Pris-sheet ─────────────────────────── */

function PriceSheet({
  open,
  searchParams,
  minKr,
  maxKr,
  total,
  onClose,
  onApply,
}: {
  open: boolean;
  searchParams: ExploreSearchParams;
  minKr: number;
  maxKr: MaxKr;
  total: number;
  onClose: () => void;
  onApply: (min: number, max: MaxKr) => void;
}) {
  const t = useTranslations("Products");
  const [min, setMin] = useState(minKr);
  const [max, setMax] = useState<MaxKr>(maxKr);

  // Sheeten monteras/avmonteras med `open` → synka in URL-värdet varje gång den öppnas.
  useEffect(() => {
    if (open) {
      setMin(minKr);
      setMax(maxKr);
    }
  }, [open, minKr, maxKr]);

  // Antalet för intervallet man håller på att ställa in — uppdateras när handen
  // stannar, inte per pixel (se usePendingCount).
  const pendingCount = usePendingCount(open, { ...searchParams, minKr: min, maxKr: max }, total);

  return (
    <Sheet
      open={open}
      title={t("priceRange")}
      onClose={onClose}
      onClear={min > 0 || max !== null ? () => onApply(0, null) : undefined}
      cta={t("resultCount", { count: pendingCount })}
      onCta={() => onApply(min, max)}
    >
      <div className="pb-2">
        {/* Fälten är REDIGERBARA — reglaget är grovt (50 kr/steg, 0–5 000) och
            duger inte för "visa mig allt över 12 000". Tomt Till-fält = inget tak. */}
        <div className="mb-4 mt-2 flex items-end justify-center gap-2.5">
          <label className="flex-1 rounded-2xl border border-ink/10 bg-ink/[0.06] px-4 py-2.5 transition-colors focus-within:border-ink/30">
            <span className="block text-xs text-ink-muted">
              {t("priceFrom")}
            </span>
            <span className="flex items-baseline gap-1">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={PRICE_MAX}
                value={min === 0 ? "" : min}
                placeholder="0"
                onChange={(e) => setMin(parseKrInput(e.target.value) ?? 0)}
                aria-label={t("minAria")}
                className="w-full min-w-0 border-0 bg-transparent p-0 text-xl font-bold tabular-nums tracking-[-0.02em] text-ink outline-none placeholder:text-ink-faint [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="shrink-0 text-sm text-ink-muted">kr</span>
            </span>
          </label>
          <span className="shrink-0 pb-4 text-ink-muted">–</span>
          <label className="flex-1 rounded-2xl border border-ink/10 bg-ink/[0.06] px-4 py-2.5 transition-colors focus-within:border-ink/30">
            <span className="block text-xs text-ink-muted">
              {t("priceTo")}
            </span>
            <span className="flex items-baseline gap-1">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={max ?? ""}
                placeholder={t("priceNoMax")}
                onChange={(e) => setMax(parseKrInput(e.target.value))}
                aria-label={t("maxAria")}
                className="w-full min-w-0 border-0 bg-transparent p-0 text-xl font-bold tabular-nums tracking-[-0.02em] text-ink outline-none placeholder:text-base placeholder:font-semibold placeholder:tracking-normal placeholder:text-ink-faint [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="shrink-0 text-sm text-ink-muted">kr</span>
            </span>
          </label>
        </div>

        {/* `touch-action: none` — utan den tolkade sheetens scroll-container varje
            drag som en ansats till lodrät scroll och reglaget "hakade upp sig"
            mitt i rörelsen. Reglagen klampar INTE mot varandra längre: de får
            passera, och värdena byter plats vid tillämpning (`onApply`). Att låta
            handtaget tvärstanna mot det andra var precis det som kändes trasigt. */}
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2.5">
            <span className="w-8 shrink-0 text-xs text-ink-muted">
              {t("min")}
            </span>
            <input
              type="range"
              min={0}
              max={PRICE_MAX}
              step={PRICE_STEP}
              value={Math.min(min, PRICE_MAX)}
              onChange={(e) => setMin(Number(e.target.value))}
              style={{ touchAction: "none" }}
              className="h-11 flex-1 cursor-pointer bg-transparent accent-holo-cyan"
              aria-label={t("minAria")}
            />
          </label>
          <label className="flex items-center gap-2.5">
            <span className="w-8 shrink-0 text-xs text-ink-muted">
              {t("max")}
            </span>
            <input
              type="range"
              min={0}
              max={PRICE_MAX}
              step={PRICE_STEP}
              // Reglaget i topp = INGET tak (null), inte "exakt 5 000 kr".
              value={max === null ? PRICE_MAX : Math.min(max, PRICE_MAX)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMax(v >= PRICE_MAX ? null : v);
              }}
              style={{ touchAction: "none" }}
              className="h-11 flex-1 cursor-pointer bg-transparent accent-holo-cyan"
              aria-label={t("maxAria")}
            />
          </label>
        </div>

        <div className="mt-3.5 flex flex-wrap gap-2">
          {PRICE_SHORTCUTS.map(([lo, hi]) => {
            const active = min === lo && max === hi;
            const label =
              lo === 0 && hi === null
                ? t("priceAll")
                : hi === null
                  ? `${lo.toLocaleString("sv-SE")}+`
                  : `${lo.toLocaleString("sv-SE")}–${hi.toLocaleString("sv-SE")}`;
            return (
              <button
                key={`${lo}-${hi}`}
                type="button"
                onClick={() => {
                  setMin(lo);
                  setMax(hi);
                }}
                aria-pressed={active}
                className={cn(
                  "h-10 min-w-[64px] flex-auto whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold tabular-nums transition-colors duration-150",
                  sheetV2Pick(active)
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}

/* ──────────────────── Fler filter (sheet) ─────────────────────── */

function MoreSheet({
  open,
  searchParams,
  categories,
  retailers,
  languages,
  total,
  onClose,
  onApply,
}: {
  open: boolean;
  searchParams: ExploreSearchParams;
  categories: FilterOption[];
  retailers: FilterOption[];
  languages: FilterOption[];
  total: number;
  onClose: () => void;
  onApply: (patch: Partial<Record<keyof ExploreSearchParams, string | undefined>>) => void;
}) {
  const t = useTranslations("Products");
  const [kategori, setKategori] = useState<string[]>([]);
  const [butik, setButik] = useState<string[]>([]);
  const [sprak, setSprak] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setKategori(csvList(searchParams.kategori));
      setButik(csvList(searchParams.butik));
      setSprak(csvList(searchParams.sprak));
    }
  }, [open, searchParams.kategori, searchParams.butik, searchParams.sprak]);

  /**
   * "Alla sealed" — en genväg, inte en kategori.
   *
   * Sealed är åtta separata kategorier (ETB, Booster Box, Tin, Blister …) och den
   * som vill se "allt utom lösa kort" fick trycka i dem en och en (ägaren
   * 2026-08-06). Chippet väljer hela knippet på ett tryck.
   * ⛔ Ingen ny kategori i databasen och ingen ny URL-parameter: det expanderar
   * till samma `kategori`-lista som om man kryssat i dem för hand, så delade
   * länkar och bakåtknappen fungerar precis som förut.
   */
  const sealedValues = categories.map((c) => c.value).filter(isSealedCategory);
  const sealedActive =
    sealedValues.length > 0 &&
    kategori.length === sealedValues.length &&
    sealedValues.every((v) => kategori.includes(v));

  const groups: {
    label: string;
    values: string[];
    set: (updater: (prev: string[]) => string[]) => void;
    all: string;
    options: FilterOption[];
    /** Extra chip före de enskilda värdena (bara kategorigruppen har ett). */
    bulk?: { label: string; active: boolean; onClick: () => void };
  }[] = [
    // Språk överst (ägarbeslut 2026-09-06): tre chips som annars låg under
    // ~45 butiker och krävde en lång scroll för det vanligaste bytet (EN/JP).
    { label: t("language"), values: sprak, set: setSprak, all: t("allLanguages"), options: languages },
    {
      label: t("category"),
      values: kategori,
      set: setKategori,
      all: t("allCategories"),
      options: categories,
      bulk: {
        label: t("allSealed"),
        active: sealedActive,
        // Andra trycket nollar gruppen — annars vore chippet en enkelriktad
        // väg och man fick avmarkera åtta kategorier för hand för att ångra.
        onClick: () => setKategori(() => (sealedActive ? [] : sealedValues)),
      },
    },
    { label: t("store"), values: butik, set: setButik, all: t("allStores"), options: retailers },
  ];

  const anySelected = kategori.length + butik.length + sprak.length > 0;
  /** Tom lista = "alla" → parametern utelämnas helt ur URL:en. */
  const join = (list: string[]) => (list.length > 0 ? list.join(",") : undefined);

  // Knappen räknar det man PRECIS kryssat i, inte det som redan är applicerat.
  const pendingCount = usePendingCount(
    open,
    { ...searchParams, kategori: join(kategori), butik: join(butik), sprak: join(sprak) },
    total
  );

  return (
    <Sheet
      open={open}
      title={t("moreFilters")}
      onClose={onClose}
      onClear={
        anySelected
          ? () => onApply({ kategori: undefined, butik: undefined, sprak: undefined })
          : undefined
      }
      cta={t("resultCount", { count: pendingCount })}
      onCta={() =>
        onApply({ kategori: join(kategori), butik: join(butik), sprak: join(sprak) })
      }
    >
      <div className="space-y-5 pb-2 pt-2">
        {groups.map((g) => (
          <div key={g.label}>
            <ExploreSheetLabel className="mb-2.5">{g.label}</ExploreSheetLabel>
            {/* FLERVAL: varje värde slås av och på för sig, och "Alla …" är inte ett
                värde utan nollställningen av gruppen (aktiv när inget är valt). */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={g.values.length === 0}
                onClick={() => g.set(() => [])}
                className={cn(
                  "h-10 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-150",
                  sheetV2Pick(g.values.length === 0)
                )}
              >
                {g.all}
              </button>
              {g.bulk && (
                <button
                  type="button"
                  aria-pressed={g.bulk.active}
                  onClick={g.bulk.onClick}
                  className={cn(
                    "h-10 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-150",
                    sheetV2Pick(g.bulk.active)
                  )}
                >
                  {g.bulk.label}
                </button>
              )}
              {g.options.map((o) => {
                const active = g.values.includes(o.value);
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      g.set((prev) =>
                        prev.includes(o.value)
                          ? prev.filter((v) => v !== o.value)
                          : [...prev, o.value]
                      )
                    }
                    className={cn(
                      "inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-150",
                      sheetV2Pick(active)
                    )}
                  >
                    {active && <IconCheck size={12} strokeWidth={3} className="shrink-0" />}
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/* ───────────────────────────── Övrigt ─────────────────────────── */

/** Speglar aktiva filter som dolda fält så sökfältets GET-submit behåller dem. */
function HiddenFilters({ searchParams }: { searchParams: ExploreSearchParams }) {
  const keys: (keyof ExploreSearchParams)[] = [
    "kategori",
    "set",
    "butik",
    "minPris",
    "maxPris",
    "lager",
    "sprak",
    "spel",
    "sortera",
  ];
  return (
    <>
      {keys.map((k) =>
        searchParams[k] ? <input key={k} type="hidden" name={k} value={searchParams[k]} /> : null
      )}
    </>
  );
}

/** Ett enda språk i URL:en ("EN"/"JP") — annars null (= alla). */
function langOf(value: string | undefined): string | null {
  const list = csvList(value);
  return list.length === 1 ? list[0] : null;
}

/** "a,b" → ["a","b"]. Tom/saknad → []. */
function csvList(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((v) => v.trim()).filter(Boolean);
}

/** URL-värde → kronor. Saknat/ogiltigt → null (= inget filter / inget tak). */
function parseKr(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

/**
 * Inmatat fältvärde → kronor. Tomt fält = null (inget värde), aldrig 0 — annars
 * hade en raderad siffra blivit ett "från 0 kr"-filter mitt i inmatningen.
 * Taket är BARA en sanity-gräns; man får skriva in större belopp än reglagets.
 */
const PRICE_INPUT_MAX = 10_000_000;
function parseKrInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(PRICE_INPUT_MAX, Math.round(n));
}
