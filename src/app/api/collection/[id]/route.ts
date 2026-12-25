import { z } from "zod";
import { apiError, jsonOk } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { removeCollectionItem, updateCollectionItem } from "@/services/collection";
import { CardCondition, CardLanguage } from "@prisma/client";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  quantity: z.number().int().min(1).max(10000).optional(),
  condition: z.nativeEnum(CardCondition).optional(),
  language: z.nativeEnum(CardLanguage).optional(),
  // nullable: ett felinmatat köppris måste gå att nolla igen — annars ligger det kvar
  // och snedvrider portföljens vinst för alltid. Negativt pris avvisas (min 0).
  purchasePrice: z.number().int().min(0).nullable().optional(), // öre
  purchaseDate: z.coerce.date().nullable().optional(),
  estimatedValue: z.number().int().min(0).optional(), // öre
  // nullable av samma skäl som köppriset: ett kort måste gå att sätta tillbaka
  // till OGRADERAT, inte bara byta till ett annat bolag.
  gradingCompany: z.string().max(50).nullable().optional(),
  grade: z.string().max(20).nullable().optional(),
  // ⛔ Ingen `imageUrl` — se POST i ../route.ts.
  notes: z.string().max(1000).optional(),
  // Flytta till pärm: id, eller null = standardpärmen.
  portfolioId: z.string().min(1).nullable().optional(),
  // Stjärnan i samlingen. Bara visning och sortering.
  favorite: z.boolean().optional(),
});

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const user = await requireUser();
    const input = updateSchema.parse(await req.json());
    const item = await updateCollectionItem(user.id, params.id, input);
    return jsonOk(item);
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const user = await requireUser();
    const result = await removeCollectionItem(user.id, params.id);
    return jsonOk(result);
  } catch (e) {
    return apiError(e);
  }
}
