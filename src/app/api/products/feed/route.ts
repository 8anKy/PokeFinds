import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, jsonCached } from "@/lib/api";
import { auth } from "@/lib/auth";
import { publicLimit } from "@/lib/public-limit";
import { getExploreFeed } from "@/services/products";
import { gameFromParam } from "@/lib/game";
import { csvEnum, csvString } from "@/lib/query-params";
import { CardLanguage, ProductCategory, StockStatus } from "@prisma/client";

/** Utforska-feed: offset-paginerad (infinite scroll). */
const feedSchema = z.object({
  query: z.string().trim().max(200).optional(),
  category: csvEnum(ProductCategory),
  setId: csvString,
  retailerId: csvString,
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  stockStatus: z.nativeEnum(StockStatus).optional(),
  excludeCardmarket: z.enum(["1"]).optional().transform((v) => v === "1" || undefined),
  language: csvEnum(CardLanguage),
  // Kortspelet (`spel`-värdet, "one-piece"). Saknas ⇒ Pokémon (src/lib/game.ts).
  game: z.string().max(20).optional().transform((v) => gameFromParam(v)),
  // "popular" finns kvar som giltigt värde (gamla länkar/bokmärken) men mappas till
  // best_match av normalizeSort i services/products.
  sort: z
    .enum(["best_match", "price_asc", "price_desc", "biggest_drop", "popular", "recently_restocked", "most_watched", "trending", "deals", "card_number_asc", "card_number_desc", "title_asc", "title_desc", "recently_added"])
    .optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

/** Svar som beror på VEM som frågar — får inte ligga kvar någonstans, varken i edge eller webbläsare. */
const PRIVATE = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(req: NextRequest) {
  try {
    const { offset, limit, ...params } = feedSchema.parse(
      Object.fromEntries(req.nextUrl.searchParams.entries())
    );
    // Söket i en egen, lägre hink: varje nytt sökord är en räkning + en sökning över hela katalogen, och en
    // sökning har högst ~21 sidor. ⛔ Den oändliga listan stannar vid första felet, så bläddringen får gott
    // om plats: 600 sidor i minuten är 14 400 produkter.
    const limited = params.query
      ? await publicLimit(req, "products-feed-search", 240)
      : await publicLimit(req, "products-feed", 600);
    if (limited) return limited;
    // "Bäst matchning" lyfter dina egna bevakningar/samling → sessionen behövs, och
    // svaret får då INTE ligga i en delad cache. Övriga sorteringar är identiska för
    // alla och cachas som förut.
    const personalizable = !params.sort || params.sort === "best_match" || params.sort === "popular";
    // "Nyligen tillagd" är admin-only och grindas HÄR också, inte bara i gränssnittet:
    // sidan visar bara första sidan, allt därefter kommer från den här routen. Utan
    // grinden hade "dölj alternativet" varit hela skyddet — och en sortering man kan
    // gissa sig till är ingen grind alls (samma resonemang som restock-historiken).
    const adminOnly = params.sort === "recently_added";
    const session = params.sort === "deals" || adminOnly || personalizable ? await auth() : null;
    const role = session?.user?.role;
    const isAdmin = role === "ADMIN" || role === "SUPERADMIN";

    // Fynd-feeden är Pro-only — gratis/utloggade får tom lista (infinite scroll stannar).
    const proOnly = params.sort === "deals";
    if (proOnly && !session?.user?.isPro) {
      return Response.json({ items: [], total: 0, hasMore: false }, PRIVATE);
    }
    if (adminOnly && !isAdmin) {
      return Response.json({ items: [], total: 0, hasMore: false }, PRIVATE);
    }

    const userId = personalizable ? session?.user?.id : undefined;
    const result = await getExploreFeed(
      { ...params, userId, page: 1, pageSize: limit },
      offset,
      limit
    );
    // ⛔ Den grindade feeden får ALDRIG i den delade cachen: CDN:en nycklar på URL:en,
    //    så admins riktiga svar och den tomma listan hade delat post — vem som får
    //    vilket beror på vem som råkade fråga först.
    return userId || adminOnly || proOnly ? Response.json(result, PRIVATE) : jsonCached(result, 120);
  } catch (e) {
    return apiError(e);
  }
}
