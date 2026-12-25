import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listCollection, valueCollectionItems } from "@/services/collection";
import { getSetCompletion } from "@/services/set-completion";
import { listPortfolios } from "@/services/portfolios";
import { toCollectionRows } from "../../collection-row";
import { slugsForCards } from "../../collection-server";
import { SamlingSetView, type SetTile } from "./samling-set-view";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Collection");
  return { title: t("metaTitle"), robots: { index: false } };
}

/**
 * SAMLINGENS SETSIDA: `/samling/set/<setets id>` — öppnas från fliken Set i samlingen.
 * Varje kort i setet, de man har i färg och de man saknar gråa (samling-set-view.tsx).
 *
 * Talen är `getSetCompletion` (samma som stapeln på /sets/[id] och raden i Set-fliken). Här läggs
 * bara kortlistan, tryckningarna och användarens köp ur setet till — på en databas som samlingen
 * redan väckt.
 */
export default async function SamlingSetPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await auth();
  if (!session?.user) redirect("/samling");
  const userId = session.user.id;
  const isPremium = session.user.isPro;
  const id = decodeURIComponent(params.id);

  const set = await prisma.cardSet.findFirst({ where: { OR: [{ id }, { slug: id }] }, select: { id: true, name: true, logoUrl: true } });
  if (!set) notFound();
  const t = await getTranslations("Collection");
  const locale = (await getLocale()) === "en" ? "en" : "sv";

  const [completion, cards, products, allItems, portfolios] = await Promise.all([
    getSetCompletion(userId, set.id),
    prisma.card.findMany({ where: { setId: set.id }, select: { id: true, name: true, number: true, imageUrl: true }, orderBy: [{ numberSortKey: "asc" }, { number: "asc" }] }),
    // Tryckningarna vi listar (samma urval som master set-nämnaren): en rad per (kort, variant).
    prisma.product.findMany({
      where: { setId: set.id, category: "SINGLE_CARD", cardId: { not: null }, hiddenAt: null },
      select: { id: true, cardId: true, variantLabel: true, slug: true, imageUrl: true },
      orderBy: { id: "asc" },
    }),
    listCollection(userId),
    listPortfolios(userId, { locale }),
  ]);

  const ownedCards = new Set(completion.ownedCardIds);
  const ownedProducts = new Set(completion.ownedProductIds);
  // Kortets produktsida: den ordinarie tryckningen när vi listar en, annars första bästa.
  const slugOf = new Map<string, string>();
  for (const p of products) if (p.cardId && p.variantLabel == null && !slugOf.has(p.cardId)) slugOf.set(p.cardId, p.slug);
  for (const p of products) if (p.cardId && !slugOf.has(p.cardId)) slugOf.set(p.cardId, p.slug);

  const cardTiles: SetTile[] = cards.map((c) => ({
    key: c.id,
    cardId: c.id,
    productId: null,
    name: c.name,
    number: c.number,
    imageUrl: c.imageUrl,
    slug: slugOf.get(c.id) ?? null,
    variant: null,
    has: ownedCards.has(c.id),
  }));

  // MASTER SET: en ruta per tryckning, i kortens ordning, ordinarie först.
  const byCard = new Map<string, { id: string; variantLabel: string | null; slug: string; imageUrl: string | null }[]>();
  const seen = new Set<string>();
  for (const p of products) {
    if (!p.cardId) continue;
    const key = `${p.cardId}|${p.variantLabel ?? ""}`;
    if (seen.has(key)) continue; // två produktrader för samma tryckning är EN tryckning
    seen.add(key);
    const list = byCard.get(p.cardId) ?? [];
    list.push({ id: p.id, variantLabel: p.variantLabel, slug: p.slug, imageUrl: p.imageUrl });
    byCard.set(p.cardId, list);
  }
  const ownedProductOfCard = new Set(products.filter((p) => p.cardId && ownedProducts.has(p.id)).map((p) => p.cardId as string));
  const printingTiles: SetTile[] = [];
  for (const c of cards) {
    const list = (byCard.get(c.id) ?? []).sort((a, b) => (a.variantLabel == null ? -1 : b.variantLabel == null ? 1 : a.variantLabel.localeCompare(b.variantLabel, "sv")));
    for (const p of list) {
      printingTiles.push({
        key: p.id,
        cardId: c.id,
        productId: p.id,
        name: c.name,
        number: c.number,
        imageUrl: p.imageUrl ?? c.imageUrl,
        slug: p.slug,
        variant: p.variantLabel,
        // En post utan produkt räknas som den ORDINARIE tryckningen (att gissa en variant vore påhitt).
        has: ownedProducts.has(p.id) || (p.variantLabel == null && ownedCards.has(c.id) && !ownedProductOfCard.has(c.id)),
      });
    }
  }

  // Användarens köp ur setet: korten (för kortets ark) och allt, även förseglat, för värdet.
  const setItems = allItems.filter((i) => i.card?.set?.id === set.id || i.product?.setId === set.id);
  const values = Object.fromEntries(await valueCollectionItems(setItems, { graded: isPremium }));
  const valueOre = setItems.reduce((a, i) => a + (values[i.id] ?? i.estimatedValue ?? 0) * i.quantity, 0);
  const cardItems = setItems.filter((i) => i.cardId != null);
  const slugByCard = await slugsForCards(cardItems.map((i) => i.cardId as string));
  const rows = toCollectionRows(cardItems, { values, slugByCard, unknownName: t("unknownItem") });

  return (
    <SamlingSetView
      name={set.name}
      logoUrl={set.logoUrl}
      cards={cardTiles}
      printings={completion.printingsTotal > 0 ? printingTiles : []}
      totals={{
        // 0 = okänt: då räknas mot korten vi listar i stället för att rita "x / 0".
        cards: completion.total > 0 ? completion.total : cards.length,
        ownedCards: completion.ownedCount,
        printings: completion.printingsTotal,
        ownedPrintings: completion.ownedPrintings,
      }}
      valueOre={valueOre}
      rows={rows}
      portfolios={portfolios}
      isPro={isPremium}
    />
  );
}
