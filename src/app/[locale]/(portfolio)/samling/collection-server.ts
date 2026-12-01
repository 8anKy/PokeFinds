import { prisma } from "@/lib/db";

/**
 * Lösa korts produktsida: kortets billigaste produkt. Delas av samlingen och samlingens setsida.
 * Bara på servern (läser databasen).
 */
export async function slugsForCards(cardIds: readonly string[]): Promise<Map<string, string>> {
  const slugByCard = new Map<string, string>();
  if (cardIds.length === 0) return slugByCard;
  const cardProducts = await prisma.product.findMany({
    where: { cardId: { in: [...new Set(cardIds)] } },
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
  return slugByCard;
}
