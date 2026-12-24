/**
 * EN OFFENTLIG SAMLING, SOM EN BESÖKARE SER DEN (profilens Portfölj-flik).
 *
 * ⛔ Läs aldrig `listCollection` för en besökare. Vem som helst kan öppna sidan hur ofta som helst, och en
 * samling får ha 20 000 poster med 1 000 tecken anteckning var: några visningar samtidigt räckte för att fylla
 * webbprocessens minne. Därför slår DATABASEN ihop posterna till rutor och lämnar ut högst PUBLIC_LOTS_READ.
 *
 * Antalen ("N objekt", "+N till", "3 st") räknas i databasen på ALLA poster och stämmer även när listan är kapad.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { singleFlight } from "@/lib/cache";
import { cheapestProductSlugByCard, valueCollectionItems } from "@/services/collection";

/**
 * Så många rutor läses och värderas, delat på pärmarna. Är samlingen större väljs de med högst sparat värde;
 * bland dem avgör dagens värde vilka som visas.
 */
export const PUBLIC_LOTS_READ = 2000;

export interface PublicCell {
  /** Den nyaste postens id — det köpförfrågan pekar på. */
  itemId: string;
  /** null = posten har varken kort, produkt, eget namn eller anteckning. */
  name: string | null;
  setName: string | null;
  imageUrl: string | null;
  slug: string | null;
  quantity: number;
}

export interface PublicBinder {
  binderId: string;
  /** Rutor i HELA pärmen, inte bara de i `cells`. */
  count: number;
  /** Mest värt först, högst så många som anroparen bad om. ⛔ Aldrig belopp. */
  cells: PublicCell[];
}

/** ⛔ Inga anteckningar och ingen egen bildadress här — se `names` nedan resp. api/collection/route.ts. */
const LOT_SELECT = {
  id: true,
  cardId: true,
  productId: true,
  condition: true,
  estimatedValue: true,
  customTitle: true,
  card: { select: { name: true, imageUrl: true, set: { select: { name: true } } } },
  product: { select: { title: true, slug: true, imageUrl: true } },
} as const;

async function readPublicBinders(
  userId: string,
  binders: { id: string; isDefault: boolean }[],
  maxCells: number
): Promise<PublicBinder[]> {
  if (binders.length === 0) return [];
  const inBinder = binders.map((b) =>
    b.isDefault ? Prisma.sql`"portfolioId" IS NULL` : Prisma.sql`"portfolioId" = ${b.id}`
  );
  // ⛔ GROUP BY = `lotKey` (lib/collection-lots.ts): samma vara är en ruta, en fritextpost är alltid sin egen.
  // Glider de isär ser besökaren andra antal än ägaren.
  const lots = await prisma.$queryRaw<
    { portfolioId: string | null; itemId: string; quantity: number; cells: number }[]
  >`
    SELECT "portfolioId", "itemId", "quantity", "cells"
      FROM (
        SELECT "portfolioId",
               (ARRAY_AGG("id" ORDER BY "createdAt" DESC))[1]    AS "itemId",
               SUM("quantity")::float8                           AS "quantity",
               MAX("createdAt")                                  AS "newest",
               (COUNT(*) OVER (PARTITION BY "portfolioId"))::int AS "cells",
               ROW_NUMBER() OVER (
                 PARTITION BY "portfolioId"
                 ORDER BY MAX("estimatedValue") DESC NULLS LAST, MAX("createdAt") DESC
               )                                                 AS "place"
          FROM "CollectionItem"
         WHERE "userId" = ${userId} AND (${Prisma.join(inBinder, " OR ")})
         GROUP BY "portfolioId", "cardId", "productId", "condition", "language",
                  COALESCE("gradingCompany", ''), COALESCE("grade", ''),
                  CASE WHEN "cardId" IS NULL AND "productId" IS NULL THEN "id" END
      ) AS lots
     WHERE "place" <= ${Math.ceil(PUBLIC_LOTS_READ / binders.length)}
     ORDER BY "newest" DESC`;

  const rows = await prisma.collectionItem.findMany({
    where: { id: { in: lots.map((l) => l.itemId) } },
    select: LOT_SELECT,
  });
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const values = await valueCollectionItems(rows);
  const worth = (l: (typeof lots)[number]) => (values.get(l.itemId) ?? 0) * l.quantity;

  const shown = binders.map((b) => {
    const mine = lots.filter((l) => l.portfolioId === (b.isDefault ? null : b.id));
    return {
      binderId: b.id,
      count: mine[0]?.cells ?? 0,
      lots: mine
        .sort((x, y) => worth(y) - worth(x))
        .slice(0, maxCells)
        .flatMap((l) => {
          const row = rowById.get(l.itemId);
          return row ? [{ row, quantity: l.quantity }] : [];
        }),
    };
  });

  const shownRows = shown.flatMap((s) => s.lots.map((l) => l.row));
  // Anteckningen är namnet på en post utan allt annat — bara de radernas text hämtas.
  const nameless = shownRows.filter((r) => !r.card && !r.product && r.customTitle == null).map((r) => r.id);
  const [slugByCard, notes] = await Promise.all([
    cheapestProductSlugByCard(shownRows.flatMap((r) => (!r.product && r.cardId ? [r.cardId] : []))),
    nameless.length
      ? prisma.collectionItem.findMany({ where: { id: { in: nameless } }, select: { id: true, notes: true } })
      : [],
  ]);
  const noteById = new Map(notes.map((n) => [n.id, n.notes]));

  return shown.map(({ binderId, count, lots: mine }) => ({
    binderId,
    count,
    cells: mine.map(({ row: r, quantity }) => ({
      itemId: r.id,
      name: r.card?.name ?? r.product?.title ?? r.customTitle ?? noteById.get(r.id) ?? null,
      setName: r.card?.set?.name ?? null,
      imageUrl: r.card?.imageUrl ?? r.product?.imageUrl ?? null,
      slug: r.product?.slug ?? (r.cardId ? (slugByCard.get(r.cardId) ?? null) : null),
      quantity,
    })),
  }));
}

/**
 * Samtidiga visningar av samma profil delar EN läsning. ⛔ Ingen cache utöver det: ett kort som tas bort eller en
 * pärm som görs privat ska vara borta vid nästa visning, och `unstable_cache` lämnar ut den gamla en gång till.
 */
export const loadPublicBinders = singleFlight(
  readPublicBinders,
  (userId, binders, maxCells) => `${userId}:${maxCells}:${binders.map((b) => b.id).join(",")}`
);
