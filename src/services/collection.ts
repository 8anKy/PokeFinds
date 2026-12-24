/** Samlingstjänster: CRUD, värdering, CSV-export/-import. */
import { z } from "zod";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { getCardValues, getProductValues, SETTLED_VALUE_SELECT } from "@/services/products";
import { COLLECTION_SETTLE_MARKER, pickCardValue, settledMarketValue, type MarketValue } from "@/lib/market-value";
import { cachedRead } from "@/lib/cache";
import { normalizePrinting, parseImportNumber } from "@/lib/import-normalize";
import type { ImportDraftRow } from "@/lib/import-rows";
import { assertCollectionRoom } from "@/services/collection-cap";
import { resolveImportRows } from "@/services/collection-import";
import { resolvePortfolioIdForWrite } from "@/services/portfolios";
import { collectionGrading } from "@/lib/graded-slab";
import {
  GRADED_VALUE_WINDOW_DAYS,
  gradedSoldValue,
  gradedValueKey,
  type GradedSalePoint,
  type GradedValue,
  type ItemGradedValue,
} from "@/lib/graded-value";
import { PRO_USER_SELECT, isPro } from "@/lib/plan";
import { priceForCondition } from "@/lib/condition-prices";
import { NOT_REVERSE_PRINTING } from "@/lib/print-variant";
import { acceptTraderaValue, type ValueSource } from "@/lib/tradera-value";
import type { CardCondition, CardLanguage } from "@prisma/client";

/**
 * Pärmfilter: `undefined` = hela samlingen, annars posterna i EN pärm
 * (standardpärmen = `portfolioId: null`, se lib/portfolio-limit.ts —
 * anroparen översätter med `portfolioItemWhere()`).
 */
export type PortfolioFilter = { portfolioId: string | null } | undefined;

/**
 * ⛔ `select`, ALDRIG `include` PÅ `card` (2026-08-05). Ett bart `include` hämtar
 * HELA Card-raden — inklusive skannerns två binärkolumner `artFingerprint` (264 B)
 * och `structFingerprint` (959 B), ~1,2 kB oanvänd binärdata per samlingsobjekt som
 * ingen kodväg någonsin läser. De kom till för bildmatchningen och smög in i varje
 * fråga som råkade göra `include: { card: true }`.
 *
 * Fälten nedan är de som faktiskt läses (samling/page.tsx, exportCollectionCsv,
 * topItems/movers här i filen) plus de billiga identitets-/etikettfälten som det
 * PUBLIKA API:t (docs/API.md, `GET /api/collection`) har serialiserat sedan tidigare
 * — de behålls så att en native-klient inte tappar en nyckel den kanske läser.
 * Lägg till fält här när en anropare behöver dem; lägg ALDRIG tillbaka `include`.
 */
const COLLECTION_INCLUDE = {
  card: {
    select: {
      id: true,
      name: true,
      number: true,
      rarity: true,
      imageUrl: true,
      language: true,
      // pokemontcg.io-id ("sv3pt5-25"). Bärs av CSV-exporten så att en
      // återimport av vår egen fil träffar EXAKT rätt kort i stället för att
      // matchas fram på nytt. Billig skalär på en rad vi ändå hämtar.
      tcgExternalId: true,
      set: { select: { id: true, name: true } },
    },
  },
  // `cardId` + `variantLabel`: produkten BÄR tryckningen ("Reverse Holo"), och
  // `cardId` behövs för att en post som lagts till från en produktsida ska kunna
  // räknas av set-kompletteringen. Båda är billiga skalärer på en rad vi ändå
  // hämtar. ⛔ Fortfarande `select`, aldrig `include`.
  product: {
    select: {
      id: true,
      title: true,
      slug: true,
      imageUrl: true,
      cardId: true,
      variantLabel: true,
      // Sealed bär sitt set här (kortlösa poster har inget `card.set`) —
      // set-portföljen kan annars inte värdera en ETB till rätt set.
      setId: true,
    },
  },
} as const;

export async function listCollection(userId: string, portfolio?: PortfolioFilter) {
  return prisma.collectionItem.findMany({
    where: { userId, ...(portfolio ?? {}) },
    include: COLLECTION_INCLUDE,
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Produkt-slug per kort = kortets BILLIGASTE produkt (den man vill inspektera).
 * Samma regel som /samling använder inline; profilens Portfölj-flik delar den.
 * Kort utan produkt saknas i kartan.
 */
export async function cheapestProductSlugByCard(cardIds: string[]): Promise<Map<string, string>> {
  const slugByCard = new Map<string, string>();
  if (cardIds.length === 0) return slugByCard;
  const products = await prisma.product.findMany({
    where: { cardId: { in: cardIds } },
    select: { cardId: true, slug: true, lowestPriceOre: true },
  });
  const bestPrice = new Map<string, number>();
  for (const p of products) {
    if (!p.cardId) continue;
    const lp = p.lowestPriceOre ?? Number.MAX_SAFE_INTEGER;
    const prev = bestPrice.get(p.cardId);
    if (prev == null || lp < prev) {
      bestPrice.set(p.cardId, lp);
      slugByCard.set(p.cardId, p.slug);
    }
  }
  return slugByCard;
}

export interface CollectionItemInput {
  cardId?: string;
  productId?: string;
  quantity?: number;
  condition?: CardCondition;
  language?: CardLanguage;
  // null = nolla köppriset igen (fel inmatat pris får inte vara permanent — det
  // skulle förgifta portföljens vinstsiffra för all framtid). undefined = rör inte.
  purchasePrice?: number | null; // öre
  purchaseDate?: Date | null;
  estimatedValue?: number; // öre
  // null = nolla graderingen igen. Ett kort kan bli AVgraderat i registret
  // (fel bolag inskrivet, eller slabben bruten) — utan null gick det bara att
  // byta till ett annat bolag, aldrig tillbaka till ograderat.
  gradingCompany?: string | null;
  grade?: string | null;
  notes?: string;
  imageUrl?: string;
  /** Pärm: undefined = rör inte (ny post ⇒ standardpärmen), null = standardpärmen. */
  portfolioId?: string | null;
  /** Favoritmärkt (stjärnan i samlingen). */
  favorite?: boolean;
}

export async function addCollectionItem(userId: string, input: CollectionItemInput) {
  // Främmande/okänd pärm ⇒ 404 här, aldrig tyst standardpärm.
  const portfolioId = await resolvePortfolioIdForWrite(userId, input.portfolioId);
  input = { ...input, portfolioId };
  if (input.cardId) {
    const card = await prisma.card.findUnique({
      where: { id: input.cardId },
      select: { id: true, language: true },
    });
    if (!card) throw new ServiceError(404, "Kortet hittades inte.");
    // ⛔ SPRÅKET FÖLJER KORTET NÄR INGEN SÄGER NÅGOT ANNAT (2026-09-07). Kolumnen
    // defaultar till EN i schemat och ingen av vägarna in (produktsidan,
    // snabbtillägget, skannern) skickar språk — så varje japansk singel låg inne
    // som ENGELSK, och Tradera-annonsen skrev ut "Språk: Engelska" på ett japanskt
    // kort. Katalogen har en EGEN kortrad per språk, alltså är kortets språk ett
    // faktum medan postens default var en gissning.
    if (input.language === undefined) input = { ...input, language: card.language };
  }
  if (input.productId) {
    const product = await prisma.product.findUnique({
      where: { id: input.productId },
      select: { id: true, cardId: true },
    });
    if (!product) throw new ServiceError(404, "Produkten hittades inte.");
    // ⛔ NUMERATORLÄCKAN (mätt 2026-08-20: 196 poster hos 12 användare).
    // Produktsidan och snabbtillägget skickar BARA `productId`
    // (product-actions.tsx, collection-quick-add.tsx), men set-kompletteringen
    // frågar på `card: { setId }` (services/set-completion.ts) och veckobrevet
    // joinar `Card` — en post utan `cardId` räknas alltså inte alls. Stapeln på
    // /sets/[id] visade för lågt, TYST, för precis de användare som lägger till
    // ur katalogen. Löst HÄR i stället för i klienterna: det täcker även native-
    // appen och det publika API:t, och SELECT:en ovan körs ändå.
    // ⚠️ Sealed har `cardId = null` på produkten — då blir posten oförändrat
    // kortlös, vilket är rätt: en ETB är inget kort i setet.
    if (!input.cardId && product.cardId) input = { ...input, cardId: product.cardId };
    // En förseglad produkt (ingen kortrad) läggs till FÖRSEGLAD när inget annat
    // sägs — schemats default NEAR_MINT är kortvokabulär och gav varje ETB
    // "Near Mint" (2026-09-22). Skannern/formulären som skickar skick vinner.
    if (!input.cardId && !product.cardId && input.condition === undefined) {
      input = { ...input, condition: "SEALED" };
    }
  }
  const addQty = input.quantity ?? 1;
  // Stacka på befintlig identisk post istället för att skapa en ny (samma kort/produkt,
  // skick, språk och gradering = samma stack). ponytail: matchar på identitet, inte köppris.
  //
  // ⛔ MEN BARA NÄR PRISET ÄR DETSAMMA (2026-08-02). Förut stacka­des ALLTID, och
  // uppdateringen skrev bara `quantity` — ett nytt köp till ett ANNAT pris fick
  // sitt inköpspris TYST KASTAT. Två köp till olika pris är två POSTER (lots);
  // gränssnittet slår ihop dem till en rad med snittpris. Se lib/collection-lots.ts
  // för varför snittet inte får bo i databasen (försäljningen behöver veta VILKET
  // exemplar som såldes, och delvis prissatt data går inte att uttrycka i ett fält).
  const stackable = await prisma.collectionItem.findFirst({
    where: {
      userId,
      cardId: input.cardId ?? null,
      productId: input.productId ?? null,
      condition: input.condition ?? "NEAR_MINT", // matchar create-defaulten i schemat
      language: input.language ?? "EN",
      gradingCompany: input.gradingCompany ?? null,
      grade: input.grade ?? null,
      // Samma pris — `null` matchar `null`, dvs två prislösa tillägg stackar
      // som förut. Prisma jämför här exakt, precis som canStackOnto gör i JS.
      purchasePrice: input.purchasePrice ?? null,
      // Samma PÄRM: samma kort i två pärmar är två poster med flit.
      portfolioId: portfolioId ?? null,
      // Ett UTTRYCKLIGT köpdatum (tilläggsarket, 2026-10-25) är en egen lot — ett köp
      // i juni stackat på ett i oktober hade tappat datumet tyst. Utan datum: som förut.
      ...(input.purchaseDate ? { purchaseDate: input.purchaseDate } : {}),
    },
  });
  if (stackable) {
    return prisma.collectionItem.update({
      where: { id: stackable.id },
      data: { quantity: stackable.quantity + addQty },
      include: COLLECTION_INCLUDE,
    });
  }
  await assertCollectionRoom(userId, 1);
  return prisma.collectionItem.create({
    data: { userId, ...input, portfolioId: portfolioId ?? null, quantity: addQty },
    include: COLLECTION_INCLUDE,
  });
}

export async function updateCollectionItem(
  userId: string,
  itemId: string,
  input: Partial<CollectionItemInput>
) {
  const item = await prisma.collectionItem.findUnique({ where: { id: itemId } });
  if (!item || item.userId !== userId) {
    throw new ServiceError(404, "Samlingsobjektet hittades inte.");
  }
  const portfolioId = await resolvePortfolioIdForWrite(userId, input.portfolioId);
  return prisma.collectionItem.update({
    where: { id: itemId },
    data: { ...input, ...(portfolioId !== undefined ? { portfolioId } : {}) },
    include: COLLECTION_INCLUDE,
  });
}

export async function removeCollectionItem(userId: string, itemId: string) {
  const item = await prisma.collectionItem.findUnique({ where: { id: itemId } });
  if (!item || item.userId !== userId) {
    throw new ServiceError(404, "Samlingsobjektet hittades inte.");
  }
  await prisma.collectionItem.delete({ where: { id: itemId } });
  return { deleted: true };
}

/**
 * Aktuellt marknadsvärde per objekt (öre, per styck). Live Cardmarket-trend via
 * kortets/produktens lägsta pris; faller tillbaka på det lagrade `estimatedValue`
 * (ögonblicksbild vid tillägg) när live-data saknas. Returnerar en map itemId →
 * värde per styck (objekt utan känt värde utelämnas).
 */
export async function valueCollectionItems(
  items: ValuableItem[],
  opts?: { graded?: boolean; source?: ValueSource }
): Promise<Map<string, number>> {
  return (await valueCollectionItemsDetailed(items, opts)).values;
}

type ValuableItem = {
  id: string;
  cardId: string | null;
  productId: string | null;
  estimatedValue: number | null;
  gradingCompany?: string | null;
  grade?: string | null;
  /** Skicket — ett löst kort värderas på sitt skick (lib/condition-prices.ts). */
  condition?: string | null;
};


/**
 * GRADERADE POSTER (Pro, ägarbeslut 2026-10-15): en slab värderas på SÅLDA affärer för
 * samma (kort, bolag, betyg) — `gradedSoldValue`, aldrig begärt. Saknas affärer behåller
 * posten sitt ograderade värde och `graded` säger det (null), så UI:t kan säga det rakt ut.
 *
 * KOSTNAD: en fråga mot GradedSale (+ en mot Product för poster som bara bär `cardId`),
 * BARA när någon post är graderad och anroparen är Pro — i en väg som redan läser DB.
 * GradedSale skrivs bara av nattens svep, så värdet rör sig en gång per natt som resten.
 */
export async function valueCollectionItemsDetailed(
  items: ValuableItem[],
  opts?: { graded?: boolean; source?: ValueSource }
): Promise<{
  values: Map<string, number>;
  graded: Map<string, ItemGradedValue>;
  /** Tradera-läget: itemId → vad värdet bygger på. Tom i Cardmarket-läget. */
  sources: Map<string, ItemValueSource>;
  /** Tradera-läget: itemId → produkten vars Tradera-median värderar posten (grafens serie). */
  traderaProduct: Map<string, string>;
}> {
  const { values, sources, traderaProduct } = await valueRawCollectionItems(items, opts?.source ?? "cardmarket");
  const graded = new Map<string, ItemGradedValue>();
  if (!opts?.graded) return { values, graded, sources, traderaProduct };

  const gradedItems = items.flatMap((i) => {
    const g = collectionGrading(i.gradingCompany, i.grade);
    return g ? [{ item: i, ...g }] : [];
  });
  if (gradedItems.length === 0) return { values, graded, sources, traderaProduct };

  // Kortposter utan produkt: kortets alla tryckningar är kandidater.
  const cardOnly = [...new Set(gradedItems.filter((g) => !g.item.productId && g.item.cardId).map((g) => g.item.cardId!))];
  const cardProducts = cardOnly.length
    ? await prisma.product.findMany({ where: { cardId: { in: cardOnly } }, select: { id: true, cardId: true } })
    : [];
  const productsByCard = new Map<string, string[]>();
  for (const p of cardProducts) {
    if (!p.cardId) continue;
    const arr = productsByCard.get(p.cardId);
    if (arr) arr.push(p.id);
    else productsByCard.set(p.cardId, [p.id]);
  }
  const candidatesFor = (i: ValuableItem): string[] =>
    i.productId ? [i.productId] : i.cardId ? (productsByCard.get(i.cardId) ?? []) : [];

  const productIds = [...new Set(gradedItems.flatMap((g) => candidatesFor(g.item)))];
  // ⛔ OTHER har inget graderat värde (ett okänt bolags 10 är inte jämförbart) —
  // frågan hoppar över det helt, och posten får `graded: null` nedan.
  const issuers = [...new Set(gradedItems.map((g) => g.issuer).filter((i) => i !== "OTHER"))];
  const sales =
    productIds.length && issuers.length
      ? await prisma.gradedSale.findMany({
          where: {
            productId: { in: productIds },
            issuer: { in: issuers },
            gradeTenths: { in: [...new Set(gradedItems.map((g) => g.gradeTenths))] },
            soldAt: { gte: new Date(Date.now() - GRADED_VALUE_WINDOW_DAYS * 86_400_000) },
          },
          select: { productId: true, issuer: true, gradeTenths: true, source: true, price: true, soldAt: true },
        })
      : [];
  const salesByKey = new Map<string, GradedSalePoint[]>();
  for (const s of sales) {
    if (s.gradeTenths == null) continue;
    const k = gradedValueKey(s.productId, s.issuer, s.gradeTenths);
    const arr = salesByKey.get(k);
    if (arr) arr.push(s);
    else salesByKey.set(k, [s]);
  }

  const now = new Date();
  for (const g of gradedItems) {
    // Flera tryckningar (kortpost utan produkt): den med flest affärer bär värdet.
    let best: GradedValue | null = null;
    if (g.issuer !== "OTHER") {
      for (const pid of candidatesFor(g.item)) {
        const v = gradedSoldValue(salesByKey.get(gradedValueKey(pid, g.issuer, g.gradeTenths)) ?? [], now);
        if (v && (!best || v.count > best.count)) best = v;
      }
    }
    if (best) {
      values.set(g.item.id, best.valueOre);
      graded.set(g.item.id, { source: best.source, count: best.count });
      // En slab värderas på sina graderade affärer i båda lägena — inte på det lösa kortets median.
      sources.delete(g.item.id);
      traderaProduct.delete(g.item.id);
    } else {
      graded.set(g.item.id, null);
    }
  }
  return { values, graded, sources, traderaProduct };
}

/** Tradera-läget: värdet bygger på Tradera-sålt (antal affärer i fönstret) eller är Cardmarket som reserv. */
export type ItemValueSource = { kind: "tradera"; sales: number } | { kind: "cardmarket" };

/**
 * Tradera-medianen per post (öre/st, före skick). Produktposten: produktens egen median.
 * Kortposten utan produkt: kortets tryckningar utom reverse (samma urval som getCardValues),
 * den med flest affärer bär värdet. Läser bara den nattfrysta kolumnen — ingen ny tabell per request.
 */
async function traderaValuesFor(
  items: ValuableItem[]
): Promise<Map<string, { productId: string; ore: number; sales: number }>> {
  const out = new Map<string, { productId: string; ore: number; sales: number }>();
  const productIds = [...new Set(items.map((i) => i.productId).filter((v): v is string => v != null))];
  const cardIds = [...new Set(items.filter((i) => !i.productId && i.cardId).map((i) => i.cardId!))];
  if (productIds.length === 0 && cardIds.length === 0) return out;
  const rows = await prisma.product.findMany({
    where: {
      settledTraderaOre: { not: null },
      OR: [
        ...(productIds.length ? [{ id: { in: productIds } }] : []),
        ...(cardIds.length ? [{ cardId: { in: cardIds }, ...NOT_REVERSE_PRINTING }] : []),
      ],
    },
    select: { id: true, cardId: true, settledTraderaOre: true, settledTraderaSales: true, settledValueOre: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const bestByCard = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (!r.cardId || !cardIds.includes(r.cardId)) continue;
    const prev = bestByCard.get(r.cardId);
    if (!prev || (r.settledTraderaSales ?? 0) > (prev.settledTraderaSales ?? 0)) bestByCard.set(r.cardId, r);
  }
  for (const i of items) {
    const r = i.productId ? byId.get(i.productId) : i.cardId ? bestByCard.get(i.cardId) : undefined;
    // Få affärer långt från Cardmarket = en felmatchad affär ⇒ ingen Tradera-värdering (acceptTraderaValue).
    if (r?.settledTraderaOre != null && acceptTraderaValue(r.settledTraderaOre, r.settledTraderaSales ?? 0, r.settledValueOre)) {
      out.set(i.id, { productId: r.id, ore: r.settledTraderaOre, sales: r.settledTraderaSales ?? 0 });
    }
  }
  return out;
}

async function valueRawCollectionItems(
  items: ValuableItem[],
  source: ValueSource = "cardmarket"
): Promise<{ values: Map<string, number>; sources: Map<string, ItemValueSource>; traderaProduct: Map<string, string> }> {
  const cardIds = items.map((i) => i.cardId).filter((v): v is string => v != null);
  const productIds = items
    .map((i) => i.productId)
    .filter((v): v is string => v != null);

  const [cardValues, productValues, tradera] = await Promise.all([
    getCardValues(cardIds),
    getProductValues(productIds),
    source === "tradera" ? traderaValuesFor(items) : Promise.resolve(new Map<string, { productId: string; ore: number; sales: number }>()),
  ]);

  const result = new Map<string, number>();
  const sources = new Map<string, ItemValueSource>();
  const traderaProduct = new Map<string, string>();
  for (const item of items) {
    // ⛔ `productId` FÖRE `cardId`. Tryckningen ÄR identitet — den produkt
    // användaren valde är varan. Ordningen är dessutom BÄRANDE sedan
    // `addCollectionItem` fyller i `cardId` från produkten: `getCardValues`
    // undantar reverse-varianter med flit (products.ts, REVERSE_VARIANT_LABELS),
    // så med kortet först hade varje reverse-post värderats som det ordinarie
    // kortet — tyst, och alltid för lågt.
    // TRADERA-LÄGET (Pro, 2026-12-05): medianen av Tradera-sålt när varan har affärer,
    // annars Cardmarket som förut — märkt, så totalen aldrig faller av att Tradera saknar data.
    const t = tradera.get(item.id);
    const cm =
      (item.productId != null ? productValues.get(item.productId) : undefined) ??
      (item.cardId != null ? cardValues.get(item.cardId) : undefined);
    const live = t?.ore ?? cm;
    if (source === "tradera" && t) {
      sources.set(item.id, { kind: "tradera", sales: t.sales });
      traderaProduct.set(item.id, t.productId);
    }
    // SKICKET (ägarbeslut 2026-10-26): ett löst kort värderas till sitt skicks pris, samma
    // procent av NM som tilläggsarket visar. Bara kortposter (förseglat bär inget skick)
    // och bara marknadsvärdet — ett eget `estimatedValue` är redan postens eget tal.
    const value =
      live != null
        ? item.cardId != null && item.condition
          ? (priceForCondition(null, item.condition, live).ore ?? live)
          : live
        : (item.estimatedValue ?? null);
    if (value != null) result.set(item.id, value);
    // Utan Tradera-affärer: Cardmarket (eller postens sparade ögonblicksbild) — märkt som reserv.
    if (source === "tradera" && !t && value != null) sources.set(item.id, { kind: "cardmarket" });
  }
  return { values: result, sources, traderaProduct };
}

export interface CollectionMover {
  id: string; // collection item-id
  name: string;
  imageUrl: string | null;
  setName: string | null;
  value: number | null; // aktuellt pris per styck (öre)
  percent: number; // 7-dagars prisförändring (%)
}

type Snap = { date: Date; avgPrice: number };
const SNAP_OFFER_SELECT = {
  price: true,
  stockStatus: true,
  url: true,
  retailer: { select: { name: true } },
} as const;
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Senaste avgPrice med datum <= `end`, annars äldsta tillgängliga (snaps är sorterade asc). */
function avgAtOrBefore(snaps: Snap[], end: number): number | null {
  let v: number | null = null;
  for (const s of snaps) {
    if (s.date.getTime() <= end) v = s.avgPrice;
    else break;
  }
  return v ?? (snaps[0]?.avgPrice ?? null);
}

/** När samlingsvärdet senast frystes (JobMarker, skrivs sist av settle-steget). */
async function readCollectionSettleMarker(): Promise<string | null> {
  const m = await prisma.jobMarker.findUnique({ where: { key: COLLECTION_SETTLE_MARKER } });
  return m?.at.toISOString() ?? null;
}
// PRICE_CACHE_TAG: CM-jobbets revalidate-steg (efter frysningen) kastar den.
const cachedCollectionSettleMarker = cachedRead(readCollectionSettleMarker, "collection-settle-marker", 3600);
async function collectionSettledAt(): Promise<Date | null> {
  let iso: string | null;
  try {
    iso = await cachedCollectionSettleMarker();
  } catch {
    // Utanför Next (veckobrevet kör som jobb) finns ingen inkrementell cache.
    iso = await readCollectionSettleMarker();
  }
  return iso ? new Date(iso) : null;
}

/**
 * Beräknar samlingens värde, kostnad, vinst, top movers och värdeutveckling över tid.
 *
 * Värdeutvecklingen är portföljens MARKNADSVÄRDE per månad: för varje månad summeras
 * varje ägt objekts marknadsvärde DEN månaden (CM-trend ur priceSnapshots) × antal.
 * Objekt räknas med från sin inköpsmånad, så kurvan stiger när man lägger till objekt
 * OCH rör sig när objektens priser ändras (kan alltså gå både upp och ner). Innevarande
 * månad använder aktuellt värde så slutpunkten matchar "Totalt värde".
 */
export async function computeCollectionValue(
  userId: string,
  opts?: {
    maxDays?: number | null;
    /** Antal toppobjekt (profilens Portfölj-flik vill se fler än 5). */
    topItems?: number;
    /** En pärm i taget: värde, graf, vinst och topplista följer valet. */
    portfolio?: PortfolioFilter;
    /**
     * Bara poster som ägdes redan då (köpdatum, annars tillagd). Veckopushen räknar
     * MARKNADENS rörelse på det man hade — annars hade nyskannade kort lästs som "vinst".
     */
    ownedOnOrBefore?: Date;
    /**
     * Värdera graderade poster på sålda affärer (Pro). Utelämnad ⇒ ägarens plan slås
     * upp (ett PK-uppslag i en väg som ändå läser DB), så att dashboard, API,
     * veckopush och samlingssidan säger samma tal.
     */
    graded?: boolean;
    /**
     * Värdekällan (Pro-växeln, 2026-12-05). "tradera" = medianen av Tradera-sålt per vara,
     * Cardmarket som märkt reserv; totalen, vinsten, procenten och grafen följer. Anroparen
     * avgör planen (effectiveValueSource) — den här funktionen litar på värdet.
     */
    source?: ValueSource;
  }
) {
  const owned = opts?.ownedOnOrBefore;
  const source: ValueSource = opts?.source ?? "cardmarket";
  const items = await prisma.collectionItem.findMany({
    where: {
      userId,
      ...(opts?.portfolio ?? {}),
      ...(owned
        ? { OR: [{ purchaseDate: { lte: owned } }, { purchaseDate: null, createdAt: { lte: owned } }] }
        : {}),
    },
    include: COLLECTION_INCLUDE,
  });

  const gradedOn =
    opts?.graded ??
    (await prisma.user
      .findUnique({ where: { id: userId }, select: PRO_USER_SELECT })
      .then((u) => (u ? isPro(u) : false)));
  // Live-värde per objekt (per styck), Cardmarket-trend med snapshot-fallback.
  // Graderade poster (Pro) på sålda affärer — se valueCollectionItemsDetailed.
  const {
    values: itemValues,
    graded: itemGraded,
    sources: itemSources,
    traderaProduct,
  } = await valueCollectionItemsDetailed(items, { graded: gradedOn, source });
  /** Värderad på graderade affärer — ingen CM-trend beskriver den, kurvan är platt. */
  const gradedValued = (id: string) => itemGraded.get(id) != null;
  const valueOf = (id: string): number | null => itemValues.get(id) ?? null;

  // Vinst/förlust räknas BARA på objekt som har BÅDE ett köppris och ett känt värde.
  // Tidigare var vinsten `totalValue - totalCost`, dvs marknadsvärdet av HELA samlingen
  // minus kostnaden för den lilla del som hade köppris — ett objekt utan kostnadsbas
  // bidrog alltså med hela sitt värde som "vinst". Vi backfyller ALDRIG köppris ur
  // estimatedValue (det är en marknadsuppskattning, inte vad någon betalat); i stället
  // utesluts objektet och UI:t säger HUR MÅNGA som uteslöts, så siffran är ärlig.
  let totalValue = 0;
  let totalCost = 0;
  let costedValue = 0; // aktuellt värde för just de objekt som har köppris
  let itemsWithoutPurchasePrice = 0;
  let profitExcludedCount = 0;
  for (const item of items) {
    const v = valueOf(item.id);
    if (v != null) totalValue += v * item.quantity;
    if (item.purchasePrice == null) itemsWithoutPurchasePrice += 1;
    if (item.purchasePrice != null && v != null) {
      totalCost += item.purchasePrice * item.quantity;
      costedValue += v * item.quantity;
    } else {
      profitExcludedCount += 1;
    }
  }
  const profit = costedValue - totalCost;
  // Köppris 0 (present/byte) ger ingen procentuell bas → null, aldrig division med noll.
  const profitPercent =
    totalCost > 0 ? Math.round((profit / totalCost) * 10000) / 100 : null;

  const topItems = [...items]
    .filter((i) => valueOf(i.id) != null)
    .sort((a, b) => valueOf(b.id)! * b.quantity - valueOf(a.id)! * a.quantity)
    .slice(0, opts?.topItems ?? 5)
    .map((i) => ({
      id: i.id,
      name: i.card?.name ?? i.product?.title ?? i.customTitle ?? "Okänt objekt",
      quantity: i.quantity,
      estimatedValue: valueOf(i.id),
      totalValue: (valueOf(i.id) ?? 0) * i.quantity,
    }));

  // ---- Prissnapshots per objekt (för historik + movers) ----
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // GRAFENS SISTA DAG = DAGEN VÄRDET SENAST FRYSTES (2026-10-12), inte "idag". Före
  // nattens Cardmarket-jobb slutar kurvan alltså på gårdagen — annars dök en ny punkt upp
  // vid midnatt och skalades mot snapshots andra jobb hunnit skriva (se settle-collection-values).
  // Ingen markör (före första körningen) ⇒ gamla beteendet: idag, dagens snapshot som ankare.
  const settledAt = await collectionSettledAt();
  const endDate = startOfDay(settledAt ?? new Date());
  const ownedFrom = (i: (typeof items)[number]) => {
    const d = startOfDay(i.purchaseDate ?? i.createdAt);
    // Tillagt efter frysningen: räknas in på sista dagen, så slutpunkten = Totalt värde.
    return d > endDate ? endDate : d;
  };
  const valued = items.filter((i) => valueOf(i.id) != null);

  const valueOverTime: { date: string; value: number }[] = [];
  let movers: CollectionMover[] = [];

  if (valued.length > 0) {
    const startDay = valued.map(ownedFrom).reduce((a, b) => (b < a ? b : a));
    const cardIds = valued.map((i) => i.cardId).filter((v): v is string => v != null);
    const productIds = valued.map((i) => i.productId).filter((v): v is string => v != null);
    // Med markör: bara snapshots FÖRE frysdagen — de skrivs aldrig om — och ankaret
    // (frysdagens snapshot) läses ur `settledTrendOre`, fryst i samma ögonblick som värdet.
    const snapSelect = {
      where: { date: settledAt ? { gte: startDay, lt: endDate } : { gte: startDay } },
      select: { date: true, avgPrice: true },
      orderBy: { date: "asc" as const },
    };

    const [cardProducts, prods] = await Promise.all([
      cardIds.length
        ? prisma.product.findMany({
            where: { cardId: { in: cardIds } },
            select: { cardId: true, ...SETTLED_VALUE_SELECT, settledTrendOre: true, offers: { select: SNAP_OFFER_SELECT }, priceSnapshots: snapSelect },
          })
        : Promise.resolve([]),
      productIds.length
        ? prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, settledTrendOre: true, offers: { select: SNAP_OFFER_SELECT }, priceSnapshots: snapSelect },
          })
        : Promise.resolve([]),
    ]);

    // Per kort: snapshots från den produkt som SATTE värdet — samma urval som
    // `getCardValues` (Cardmarket först, lägsta som reserv). ⛔ Glider urvalen isär
    // ankras kurvan i en annan produkts trend än den siffra den ska förklara.
    type SnapSeries = { snaps: Snap[]; anchor: number | null };
    const cardSnaps = new Map<string, SnapSeries>();
    const cardCandidates = new Map<string, { value: MarketValue; series: SnapSeries }[]>();
    for (const p of cardProducts) {
      if (!p.cardId) continue;
      const value = settledMarketValue(p);
      if (value.price == null) continue;
      const series = { snaps: p.priceSnapshots, anchor: p.settledTrendOre };
      const bucket = cardCandidates.get(p.cardId);
      if (bucket) bucket.push({ value, series });
      else cardCandidates.set(p.cardId, [{ value, series }]);
    }
    for (const [cardId, candidates] of cardCandidates) {
      const winner = pickCardValue(candidates.map((c) => c.value));
      const match = candidates.find(
        (c) => c.value.price === winner.price && c.value.fromCardmarket === winner.fromCardmarket
      );
      if (match) cardSnaps.set(cardId, match.series);
    }
    const prodSnaps = new Map<string, SnapSeries>();
    for (const p of prods) prodSnaps.set(p.id, { snaps: p.priceSnapshots, anchor: p.settledTrendOre });

    // TRADERA-LÄGET: poster som värderas på Tradera rör sig med produktens Tradera-punkter
    // (TraderaValueSnapshot, en per natt sedan 2026-12-05), ankrade i den frysta medianen.
    const traderaSnaps = new Map<string, SnapSeries>();
    let traderaFrom: Date | null = null;
    if (source === "tradera" && traderaProduct.size > 0) {
      const ids = [...new Set(traderaProduct.values())];
      const [tRows, anchors] = await Promise.all([
        prisma.traderaValueSnapshot.findMany({
          where: { productId: { in: ids }, date: settledAt ? { gte: startDay, lt: endDate } : { gte: startDay } },
          select: { productId: true, date: true, valueOre: true },
          orderBy: { date: "asc" },
        }),
        prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, settledTraderaOre: true } }),
        ]);
      const anchorById = new Map(anchors.map((a) => [a.id, a.settledTraderaOre]));
      for (const id of ids) traderaSnaps.set(id, { snaps: [], anchor: anchorById.get(id) ?? null });
      for (const r of tRows) {
        traderaSnaps.get(r.productId)!.snaps.push({ date: r.date, avgPrice: r.valueOre });
        if (!traderaFrom || r.date < traderaFrom) traderaFrom = r.date;
      }
    }

    const seriesForItem = (i: (typeof items)[number]): SnapSeries | undefined => {
      const tp = traderaProduct.get(i.id);
      if (tp) return traderaSnaps.get(tp);
      return i.cardId ? cardSnaps.get(i.cardId) : i.productId ? prodSnaps.get(i.productId) : undefined;
    };
    const snapsForItem = (i: (typeof items)[number]): Snap[] | undefined => seriesForItem(i)?.snaps;

    // Värdeutveckling: per objekt ANKRAS i dess AKTUELLA värde (samma källa som
    // "Totalt värde" → ingen klippa/enhetskrock), och CM-trenden används bara för
    // den RELATIVA rörelsen bakåt i tiden: värde(månad) = nuvärde × trend(månad)/trend(nu).
    // Objekt utan trend → platt på nuvärdet. Slutpunkten = summan av nuvärden = Totalt värde.
    const nowMs = Date.now();
    const valuedInfo = valued.map((i) => {
      const series = seriesForItem(i);
      const snaps = series?.snaps;
      // Ankaret: frysögonblickets snapshot. Utan markör (eller aldrig fryst) ⇒ senaste.
      const trendNow =
        settledAt && series?.anchor != null && series.anchor > 0
          ? series.anchor
          : snaps && snaps.length ? avgAtOrBefore(snaps, nowMs) : null;
      return {
        quantity: i.quantity,
        current: valueOf(i.id) ?? 0,
        from: ownedFrom(i).getTime(),
        // ⛔ En slab rör sig inte med det OGRADERADE kortets CM-trend — platt på sitt värde.
        snaps: !gradedValued(i.id) && snaps && snaps.length && trendNow && trendNow > 0 ? snaps : null,
        trendNow: trendNow ?? 0,
      };
    });

    const endMs = endDate.getTime();
    // Plan-tak: gratis-användare ser bara de senaste maxDays dagarna (premium = full).
    const capStart =
      opts?.maxDays != null
        ? startOfDay(new Date(endMs - opts.maxDays * 86_400_000))
        : null;
    let seriesStart = capStart && capStart > startDay ? capStart : startDay;
    // Tradera-grafen börjar natten då de första Tradera-punkterna skrevs — aldrig bakåtdiktad.
    // Före första natten finns bara slutpunkten (= Totalt värde).
    if (source === "tradera") {
      const tStart = traderaFrom ? startOfDay(traderaFrom) : endDate;
      if (tStart > seriesStart) seriesStart = tStart;
    }
    const cursor = new Date(seriesStart);
    while (cursor.getTime() <= endMs) {
      const dayEnd = new Date(
        cursor.getFullYear(),
        cursor.getMonth(),
        cursor.getDate(),
        23,
        59,
        59
      ).getTime();
      let total = 0;
      const isLastDay = cursor.getTime() === endMs;
      for (const v of valuedInfo) {
        if (v.from > cursor.getTime()) continue;
        let per = v.current;
        // Sista dagen ÄR det frysta värdet (snapshots före frysdagen finns, men inte dess egen).
        if (v.snaps && !isLastDay) {
          const t = avgAtOrBefore(v.snaps, dayEnd);
          if (t != null) per = Math.round(v.current * (t / v.trendNow));
        }
        total += per * v.quantity;
      }
      valueOverTime.push({ date: dayKey(cursor), value: total });
      cursor.setDate(cursor.getDate() + 1);
    }

    // Top movers — störst 7-dagars prisökning (kräver ≥2 objekt i samlingen).
    if (items.length >= 2) {
      const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const list: CollectionMover[] = [];
      for (const i of valued) {
        if (gradedValued(i.id)) continue; // ingen trendserie för en slab (se ovan)
        const snaps = snapsForItem(i);
        if (!snaps || snaps.length < 2) continue;
        const latest = snaps[snaps.length - 1].avgPrice;
        const old = avgAtOrBefore(snaps, weekAgo);
        if (old == null || old <= 0) continue;
        const percent = Math.round(((latest - old) / old) * 10000) / 100;
        if (percent <= 0) continue;
        list.push({
          id: i.id,
          name: i.card?.name ?? i.product?.title ?? i.customTitle ?? "Okänt objekt",
          imageUrl: i.imageUrl ?? i.card?.imageUrl ?? i.product?.imageUrl ?? null,
          setName: i.card?.set?.name ?? null,
          value: valueOf(i.id),
          percent,
        });
      }
      list.sort((a, b) => b.percent - a.percent);
      movers = list;
    }
  }

  return {
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    uniqueItems: items.length,
    totalValue,
    totalCost,
    /** Aktuellt värde för de objekt som ingår i vinsten (jämförbart med totalCost). */
    costedValue,
    profit,
    profitPercent,
    /** Antal poster som ingår i vinsten. 0 → visa ingen vinstsiffra alls. */
    profitItemCount: items.length - profitExcludedCount,
    /** Antal poster som INTE ingår (saknar köppris eller aktuellt värde). */
    profitExcludedCount,
    /** Delmängd av ovan: saknar enbart köppris (det användaren själv kan åtgärda). */
    itemsWithoutPurchasePrice,
    topItems,
    movers,
    valueOverTime,
    /** itemId → aktuellt värde per styck (öre). För live-priser i tabellen. */
    itemValues: Object.fromEntries(itemValues),
    /**
     * itemId → vad en GRADERAD post värderades på (bara Pro): `{source, count}` = sålda
     * affärer, `null` = inga affärer ännu ⇒ ograderat värde. Ograderade poster saknas.
     */
    itemGraded: Object.fromEntries(itemGraded) as Record<string, ItemGradedValue>,
    /** Värdekällan som räknades. */
    valueSource: source,
    /** Tradera-läget: itemId → Tradera-sålt (antal affärer) eller Cardmarket-reserv. */
    itemSources: Object.fromEntries(itemSources) as Record<string, ItemValueSource>,
  };
}

// ---------- CSV ----------

/**
 * ⛔ DE TIO FÖRSTA KOLUMNERNA LIGGER FAST — nya läggs SIST.
 *
 * Exporten är någons backup. En användare som exporterade i fjol och importerar
 * i år ska få tillbaka sin samling, och en kolumn som byter PLATS bryter varje
 * kalkylark och skript någon byggt ovanpå filen.
 *
 * De fem sista tillkom 2026-09-10 och gör återimporten EXAKT i stället för
 * gissad: `tcgId` (pokemontcg.io-id) binder singeln, `slug` binder produkten
 * (enda vägen för sealed, som saknar kort), och set/nummer/variant gör filen
 * läsbar för en människa som öppnar den i Excel.
 */
const CSV_HEADERS = [
  "name",
  "quantity",
  "condition",
  "language",
  "purchasePrice",
  "purchaseDate",
  "estimatedValue",
  "gradingCompany",
  "grade",
  "notes",
  "set",
  "number",
  "variant",
  "tcgId",
  "slug",
  // 2026-09-21: pärmens namn, SIST enligt regeln ovan. Läses inte av importen
  // (allt importerat landar i standardpärmen) — kolumnen finns för människan.
  "portfolio",
] as const;

function csvEscape(value: string): string {
  if (/[",\n\r;]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Genererar en CSV-sträng av användarens samling. Priser i öre. */
export async function exportCollectionCsv(userId: string): Promise<string> {
  const [items, portfolios] = await Promise.all([
    listCollection(userId),
    prisma.portfolio.findMany({ where: { userId }, select: { id: true, name: true, isDefault: true } }),
  ]);
  const portfolioName = (id: string | null) =>
    (id == null ? portfolios.find((p) => p.isDefault) : portfolios.find((p) => p.id === id))?.name ?? "";
  const lines = [CSV_HEADERS.join(",")];
  for (const item of items) {
    const name = item.card?.name ?? item.product?.title ?? item.customTitle ?? "";
    lines.push(
      [
        csvEscape(name),
        String(item.quantity),
        item.condition,
        item.language,
        item.purchasePrice != null ? String(item.purchasePrice) : "",
        item.purchaseDate ? item.purchaseDate.toISOString().slice(0, 10) : "",
        item.estimatedValue != null ? String(item.estimatedValue) : "",
        csvEscape(item.gradingCompany ?? ""),
        csvEscape(item.grade ?? ""),
        csvEscape(item.notes ?? ""),
        csvEscape(item.card?.set?.name ?? ""),
        csvEscape(item.card?.number ?? ""),
        csvEscape(item.product?.variantLabel ?? ""),
        csvEscape(item.card?.tcgExternalId ?? ""),
        csvEscape(item.product?.slug ?? ""),
        csvEscape(portfolioName(item.portfolioId)),
      ].join(",")
    );
  }
  return lines.join("\n");
}

const importRowSchema = z.object({
  name: z.string().min(1, "Namn krävs."),
  // Identitetsfälten. Valfria för bakåtkompatibilitet, men utan dem kan raden
  // bara matchas på NAMN — och ett namn är inte en identitet (se nedan).
  set: z.string().max(200).optional(),
  setCode: z.string().max(40).optional(),
  number: z.union([z.string(), z.number()]).optional(),
  variant: z.string().max(60).optional(),
  tcgId: z.string().max(100).optional(),
  slug: z.string().max(200).optional(),
  quantity: z.coerce.number().int().min(1).default(1),
  condition: z
    .enum(["MINT", "NEAR_MINT", "EXCELLENT", "GOOD", "LIGHT_PLAYED", "PLAYED", "POOR", "SEALED"])
    .default("NEAR_MINT"),
  language: z.enum(["SV", "EN", "JP", "DE", "FR", "OTHER"]).default("EN"),
  purchasePrice: z.coerce.number().int().min(0).optional(),
  purchaseDate: z.coerce.date().optional(),
  estimatedValue: z.coerce.number().int().min(0).optional(),
  gradingCompany: z.string().max(50).optional(),
  grade: z.string().max(20).optional(),
  notes: z.string().max(1000).optional(),
});

export type ImportRow = z.input<typeof importRowSchema>;

export interface ImportResult {
  imported: number;
  errors: { row: number; message: string }[];
  /** Rader som inte kunde bindas till katalogen och blev fritextposter. */
  unmatched: number;
}

/**
 * Importerar samlingsrader (publikt API + native-klienten). Validerar varje rad,
 * returnerar fel per rad och skapar de giltiga.
 *
 * ⛔ NAMNET ÄR INTE EN IDENTITET (lagat 2026-09-10). Den här funktionen gjorde
 * `findMany({ name: { in: … } })` och tog första träffen per namn: "Pikachu"
 * finns på hundratals kort i katalogen, så posten fick ett GODTYCKLIGT kort —
 * fel set, fel bild, fel värde, tyst. Matchningen går nu genom samma stege som
 * webbimporten (`services/collection-import.ts`): slug → pokemontcg-id → set +
 * nummer → namn + nummer → namn + set → namn, och namnet får bara vinna när det
 * är ENTYDIGT.
 *
 * ⛔ EN TVETYDIG RAD BLIR FRITEXT, INTE EN GISSNING. Det publika API:t har ingen
 * användare att fråga, så en rad med flera kandidater skrivs som en post med
 * `customTitle` — den syns i samlingen, saknar värde, och ljuger inte om vilket
 * kort den är. `unmatched` i svaret säger hur många det blev.
 */
export async function importCollectionRows(
  userId: string,
  rows: unknown[]
): Promise<ImportResult> {
  const errors: { row: number; message: string }[] = [];
  const valid: { row: number; data: z.output<typeof importRowSchema> }[] = [];

  rows.forEach((raw, index) => {
    const parsed = importRowSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      errors.push({
        row: index + 1,
        message: `Ogiltig rad: ${issue.path.join(".")} – ${issue.message}`,
      });
    } else {
      valid.push({ row: index + 1, data: parsed.data });
    }
  });

  if (valid.length === 0) return { imported: 0, errors, unmatched: 0 };
  await assertCollectionRoom(userId, valid.length);

  const drafts: ImportDraftRow[] = valid.map((v) => ({
    row: v.row,
    name: v.data.name,
    setName: v.data.set ?? "",
    setCode: v.data.setCode ?? "",
    number: parseImportNumber(String(v.data.number ?? "")),
    quantity: v.data.quantity,
    condition: v.data.condition,
    language: v.data.language,
    variantLabel: v.data.variant ? normalizePrinting(v.data.variant) : null,
    purchasePrice: v.data.purchasePrice ?? null,
    purchaseDate: v.data.purchaseDate ?? null,
    estimatedValue: v.data.estimatedValue ?? null,
    gradingCompany: v.data.gradingCompany ?? null,
    grade: v.data.grade ?? null,
    notes: v.data.notes ?? null,
    externalId: v.data.tcgId ?? null,
    slug: v.data.slug ?? null,
    itemType: null,
  }));

  const resolved = await resolveImportRows(drafts);
  const matchByRow = new Map(resolved.map((r) => [r.row, r]));
  let unmatched = 0;

  await prisma.$transaction(
    drafts.map((draft) => {
      const hit = matchByRow.get(draft.row);
      const match = hit?.status === "matched" ? hit.match : null;
      if (!match) unmatched++;
      return prisma.collectionItem.create({
        data: {
          userId,
          cardId: match?.cardId ?? undefined,
          productId: match?.productId ?? undefined,
          customTitle: match ? undefined : draft.name.slice(0, 300),
          quantity: draft.quantity,
          condition: draft.condition ?? undefined,
          language: draft.language ?? undefined,
          purchasePrice: draft.purchasePrice ?? undefined,
          purchaseDate: draft.purchaseDate ?? undefined,
          estimatedValue: draft.estimatedValue ?? undefined,
          gradingCompany: draft.gradingCompany ?? undefined,
          grade: draft.grade ?? undefined,
          notes: draft.notes ?? undefined,
        },
      });
    })
  );

  return { imported: valid.length, errors, unmatched };
}
