import type { ItemGradedValue } from "@/lib/graded-value";
import type { ItemValueSource } from "@/services/collection";

/**
 * EN SAMLINGSPOST som samlingens ytor ritar den (ett köp, med antal). Byggs på servern av
 * `toCollectionRows` (collection-rows.ts) och delas av samlingen, setsidan och säljflödet.
 */
export interface CollectionRow {
  id: string;
  // Identiteten som avgör vilka POSTER som är samma vara (se lotKey i
  // @/lib/collection-lots). Utan dem kan gränssnittet inte gruppera köp — och de
  // får inte härledas ur namn/bild: två kort kan heta likadant.
  cardId: string | null;
  productId: string | null;
  name: string;
  slug: string | null; // produktsida att inspektera (singel → kortets billigaste produkt)
  imageUrl: string | null;
  setName: string | null;
  quantity: number;
  condition: string;
  language: string;
  purchasePrice: number | null; // öre
  purchaseDate: string | null; // ISO
  /** När posten lades in (createdAt, ISO) — datumet när inköpsdatum saknas. */
  addedAt?: string | null;
  /** Posten har en aktiv Tradera-annons (traderaItemId). */
  traderaListed?: boolean;
  estimatedValue: number | null; // öre
  gradingCompany: string | null;
  grade: string | null;
  /**
   * GRADERAD post hos Pro: vad `estimatedValue` bygger på — sålda affärer
   * (`{source, count}`) eller `null` = inga affärer ännu (ograderat värde).
   * undefined = ograderad post, eller gratiskonto (värdet är då alltid ograderat).
   */
  gradedValue?: ItemGradedValue;
  /** Tradera-läget (Pro): Tradera-sålt (antal affärer) eller Cardmarket-reserv. undefined = Cardmarket-läget. */
  valueSource?: ItemValueSource;
  notes: string | null;
  /** Pärm; null = standardpärmen. */
  portfolioId: string | null;
  /** Förseglad produkt (ingen kortrad): två skick, ingen gradering. */
  sealed: boolean;
  /** Favoritmärkt (stjärnan i nya samlingen). */
  favorite?: boolean;
}

/** Det `toCollectionRows` behöver ur en samlingspost (formen `listCollection` ger). */
export interface CollectionItemLike {
  id: string;
  cardId: string | null;
  productId: string | null;
  quantity: number;
  condition: string;
  language: string;
  purchasePrice: number | null;
  purchaseDate: Date | null;
  createdAt: Date;
  traderaItemId: string | null;
  estimatedValue: number | null;
  gradingCompany: string | null;
  grade: string | null;
  notes: string | null;
  customTitle: string | null;
  imageUrl: string | null;
  portfolioId: string | null;
  favorite: boolean;
  card: { name: string; imageUrl: string | null; set: { name: string } | null } | null;
  product: { title: string; slug: string; imageUrl: string | null } | null;
}

/**
 * Samlingsposter → rader för ytan. `values` är värdet per styck (live, annars faller raden
 * tillbaka på postens sparade ögonblicksbild), `graded` vad en graderad posts värde bygger på
 * (bara Pro), `slugByCard` produktsidan för ett löst kort.
 */
export function toCollectionRows(
  items: readonly CollectionItemLike[],
  opts: {
    values: Record<string, number>;
    graded?: Record<string, ItemGradedValue>;
    sources?: Record<string, ItemValueSource>;
    slugByCard: ReadonlyMap<string, string>;
    unknownName: string;
  }
): CollectionRow[] {
  return items.map((item) => ({
    id: item.id,
    cardId: item.cardId,
    productId: item.productId,
    name: item.card?.name ?? item.product?.title ?? item.customTitle ?? item.notes ?? opts.unknownName,
    slug: item.product?.slug ?? (item.cardId ? opts.slugByCard.get(item.cardId) ?? null : null),
    imageUrl: item.imageUrl ?? item.card?.imageUrl ?? item.product?.imageUrl ?? null,
    setName: item.card?.set?.name ?? null,
    quantity: item.quantity,
    condition: item.condition,
    language: item.language,
    purchasePrice: item.purchasePrice,
    purchaseDate: item.purchaseDate ? item.purchaseDate.toISOString() : null,
    addedAt: item.createdAt.toISOString(),
    traderaListed: item.traderaItemId != null,
    estimatedValue: opts.values[item.id] ?? item.estimatedValue,
    gradingCompany: item.gradingCompany,
    grade: item.grade,
    gradedValue: opts.graded?.[item.id],
    valueSource: opts.sources?.[item.id],
    notes: item.notes,
    portfolioId: item.portfolioId,
    // Förseglad produkt = en post utan kort (se isSealedCollectionItem).
    sealed: item.cardId == null && item.productId != null,
    favorite: item.favorite,
  }));
}
