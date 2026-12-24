import type { NextRequest } from "next/server";
import { z } from "zod";
import { gameFromParam } from "@/lib/game";
import { apiError, jsonOk } from "@/lib/api";
import { publicLimit } from "@/lib/public-limit";
import { searchProducts } from "@/services/products";
import { trackEvent } from "@/services/analytics";
import { CardLanguage, ProductCategory, StockStatus } from "@prisma/client";

export const dynamic = "force-dynamic";

const searchSchema = z.object({
  query: z.string().trim().max(200).optional(),
  category: z.nativeEnum(ProductCategory).optional(),
  setId: z.string().optional(),
  minPrice: z.coerce.number().int().min(0).optional(), // öre
  maxPrice: z.coerce.number().int().min(0).optional(), // öre
  stockStatus: z.nativeEnum(StockStatus).optional(),
  language: z.nativeEnum(CardLanguage).optional(),
  // Kortspelet (`spel`-värdet, "one-piece"). Saknas ⇒ Pokémon (src/lib/game.ts).
  game: z.string().max(20).optional().transform((v) => gameFromParam(v)),
  sort: z
    .enum([
      "price_asc",
      "price_desc",
      "biggest_drop",
      "popular",
      "recently_restocked",
      "most_watched",
      "trending",
      "card_number_asc",
      "card_number_desc",
      "best_match",
      "title_asc",
      "title_desc",
    ])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

export async function GET(req: NextRequest) {
  try {
    // Varje nytt sökord är en räkning + en sökning över hela katalogen.
    const limited = await publicLimit(req, "products", 120);
    if (limited) return limited;
    const params = searchSchema.parse(
      Object.fromEntries(req.nextUrl.searchParams.entries())
    );
    const result = await searchProducts(params);
    if (params.query) {
      await trackEvent("search", undefined, {
        query: params.query,
        results: result.total,
      });
    }
    return jsonOk(result);
  } catch (e) {
    return apiError(e);
  }
}
