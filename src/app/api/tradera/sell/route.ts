import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiError, jsonOk } from "@/lib/api";
import { ServiceError } from "@/lib/errors";
import { readJsonCapped } from "@/lib/body-limit";
import {
  createTraderaListing,
  traderaCategoryId,
  traderaLanguageTerm,
  parseImage,
} from "@/lib/tradera-sell";
import { groupListingTitle } from "@/lib/tradera-group";
import {
  AUCTION_DURATIONS,
  BUY_NOW_DURATION_DAYS,
  DEFAULT_AUCTION_DURATION,
  ITEM_TYPE_AUCTION,
  ITEM_TYPE_BUY_NOW,
  conditionLabel,
  gradingLabel,
  traderaGrade,
  traderaGradingIssuer,
} from "@/lib/tradera-listing-options";

export const dynamic = "force-dynamic";

/**
 * Hårt body-tak, verkställs INNAN kroppen buffras. Klienten skalar foton till
 * 1600 px JPEG (~0,2–0,6 MB styck), så 32 MB täcker 12 ovanligt stora foton
 * med bred marginal — schemat ensamt tillät ~96 MB att buffras först.
 */
const MAX_BODY_BYTES = 32 * 1024 * 1024;

const schema = z.object({
  /** Posten annonsen tas ur (ett exemplar), när `copies` saknas. */
  collectionItemId: z.string().min(1),
  /**
   * EN annons, FLERA exemplar (ägaren 2026-10-05): posterna och hur många exemplar ur
   * var och en. Alla måste vara samma vara som `collectionItemId`. Utelämnat = ett
   * exemplar ur `collectionItemId` (äldre klienter, skannern).
   */
  copies: z
    .array(z.object({ collectionItemId: z.string().min(1), quantity: z.number().int().min(1).max(500) }))
    .min(1)
    .max(50)
    .optional(),
  /**
   * `true` = posterna i `copies` är OLIKA varor som säljs i EN annons (ägarbeslut
   * 2026-11-29). Annonsen får en egen rubrik ("5 kort: …") och en text som räknar
   * upp korten; sålt-synken delar beloppet på korten efter marknadsvärde.
   */
  group: z.boolean().optional(),
  /** Köp nu-pris. För en auktion är det ett VALFRITT "köp direkt"-pris. */
  priceKr: z.number().int().positive().optional(),
  /** Auktionens utgångspris. Krävs när listingType = AUCTION. */
  startPriceKr: z.number().int().positive().optional(),
  listingType: z.enum(["BUY_NOW", "AUCTION"]).default("BUY_NOW"),
  /** Auktionens löptid i dagar. Köp nu ligger alltid 60 dagar. */
  durationDays: z
    .number()
    .int()
    .refine((d) => (AUCTION_DURATIONS as readonly number[]).includes(d), "Ogiltig löptid.")
    .optional(),
  /**
   * Ett eller flera fraktsätt. Utan `productId` är raden "eget belopp"
   * (Traderas Alternative), annars ett riktigt fraktbolag ur
   * /api/tradera/shipping-options.
   */
  shippingOptions: z
    .array(
      z.object({
        costKr: z.number().int().min(0),
        productId: z.number().int().positive().optional(),
        providerId: z.number().int().positive().optional(),
        weightKg: z.number().positive().max(50).optional(),
      })
    )
    .min(1, "Välj minst ett fraktsätt.")
    .max(8),
  /** Momssats i procent — bara för den som redovisar moms. */
  vatPercent: z
    .number()
    .int()
    .refine((v) => [0, 6, 12, 25].includes(v), "Ogiltig momssats.")
    .optional(),
  condition: z.string().optional(),
  /** Graderingsbolag och betyg — fri text in, Traderas termer ut (se traderaGradingIssuer). */
  gradingCompany: z.string().trim().max(50).optional(),
  grade: z.string().trim().max(10).optional(),
  description: z.string().trim().max(4000).optional(), // egen text; annars auto-genererad
  // data:-URL:er med foton på det egna objektet (första = huvudbild). Tradera tar max 12.
  // max 8M tecken/bild (≈6 MB binärt) — utan tak kan en inloggad användare POSTa obegränsat stora bodies.
  imagesBase64: z.array(z.string().min(100).max(8_000_000)).min(1).max(12),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const me = await prisma.user.findUnique({
      where: { id: user.id },
      select: { traderaUserId: true, traderaToken: true, traderaTokenExpiresAt: true },
    });
    if (!me?.traderaUserId || !me.traderaToken) {
      throw new ServiceError(400, "Anslut ditt Tradera-konto först (Inställningar).");
    }
    if (me.traderaTokenExpiresAt && me.traderaTokenExpiresAt < new Date()) {
      throw new ServiceError(400, "Tradera-kopplingen har gått ut. Anslut kontot igen.");
    }

    const input = schema.parse(await readJsonCapped(req, MAX_BODY_BYTES));

    const item = await prisma.collectionItem.findFirst({
      where: { id: input.collectionItemId, userId: user.id },
      include: { card: { include: { set: true } }, product: true },
    });
    if (!item) throw new ServiceError(404, "Objektet hittades inte i din samling.");

    // Exemplaren annonsen gäller. Alla ur samma vara (kort/produkt + skick + språk +
    // gradering) — en annons med "4 st" får aldrig blanda två olika saker.
    const wanted = new Map<string, number>();
    for (const c of input.copies ?? [{ collectionItemId: item.id, quantity: 1 }]) {
      wanted.set(c.collectionItemId, (wanted.get(c.collectionItemId) ?? 0) + c.quantity);
    }
    const bundleRows = await prisma.collectionItem.findMany({
      where: { id: { in: [...wanted.keys()] }, userId: user.id },
      include: { card: { include: { set: true } }, product: true },
    });
    const isGroup = input.group === true && wanted.size > 1;
    const sameThing = (r: (typeof bundleRows)[number]) =>
      r.cardId === item.cardId &&
      r.productId === item.productId &&
      r.condition === item.condition &&
      r.language === item.language &&
      (r.gradingCompany ?? null) === (item.gradingCompany ?? null) &&
      (r.grade ?? null) === (item.grade ?? null);
    if (
      bundleRows.length !== wanted.size ||
      bundleRows.some((r) => (!isGroup && !sameThing(r)) || (wanted.get(r.id) ?? 0) > r.quantity)
    ) {
      throw new ServiceError(400, "Exemplaren hittades inte i din samling.");
    }
    const bundleCount = [...wanted.values()].reduce((a, b) => a + b, 0);

    const isSingle = !!item.cardId;
    const name = item.card?.name ?? item.product?.title ?? item.customTitle ?? item.notes ?? "Pokémon-kort";
    const setName = item.card?.set?.name ?? null;
    const number = item.card?.number ?? null;
    const condLabel = conditionLabel(input.condition ?? item.condition, isSingle);
    // ⛔ SPRÅKET ÄR KORTETS, INTE POSTENS. `CollectionItem.language` defaultar till
    // EN och sätts sällan av användaren, så en japansk singel fick "Språk: Engelska"
    // i annonsen (rapporterat 2026-09-07). Katalogen har en EGEN kortrad per språk,
    // alltså är kortets språk ett faktum medan postens är ett antagande.
    const language = item.card?.language ?? item.language;
    const grading = gradingLabel(
      input.gradingCompany ?? item.gradingCompany,
      input.grade ?? item.grade
    );

    const titleParts = [name, setName, number ? `#${number}` : null, grading]
      .filter(Boolean)
      .join(" · ");
    // Gruppen: korten i den ordning klienten skickade dem, var och en med sitt eget skick.
    const groupRows = isGroup
      ? [...wanted.keys()].map((id) => bundleRows.find((r) => r.id === id)!).filter(Boolean)
      : [];
    const rowName = (r: (typeof bundleRows)[number]) =>
      r.card?.name ?? r.product?.title ?? r.customTitle ?? r.notes ?? "Pokémon-kort";
    const title = isGroup
      ? groupListingTitle(
          groupRows.flatMap((r) => Array(wanted.get(r.id) ?? 1).fill(rowName(r)) as string[]),
          undefined,
          groupRows.every((r) => r.cardId) ? "kort" : "objekt"
        )
      : `${bundleCount > 1 ? `${bundleCount} st · ` : ""}${titleParts} · ${condLabel}`;

    const autoDescription = [
      `${name}${setName ? `, ${setName}` : ""}${number ? ` (#${number})` : ""}`,
      bundleCount > 1 ? `Antal: ${bundleCount} st (säljs tillsammans)` : null,
      grading ? `Gradering: ${grading}` : null,
      `Skick: ${condLabel}`,
      isSingle ? "Språk: " + (traderaLanguageTerm(language) ?? language) : null,
      "",
      // ⛔ Ingen "Säljes av privatperson" (ägarbeslut 2026-09-07): den var varken
      // sann för alla säljare eller något en köpare behöver läsa i varje annons.
      bundleCount > 1 ? "Bilderna visar de exakta objekten." : "Bilden visar det exakta objektet.",
    ]
      .filter((l) => l !== null)
      .join("\n");
    const groupDescription = [
      `${bundleCount} ${groupRows.every((r) => r.cardId) ? "Pokémon-kort" : "Pokémon-varor"} som säljs tillsammans:`,
      ...groupRows.map((r) => {
        const q = wanted.get(r.id) ?? 1;
        const set = r.card?.set?.name;
        const nr = r.card?.number;
        return `· ${q > 1 ? `${q} × ` : ""}${rowName(r)}${set ? `, ${set}` : ""}${nr ? ` (#${nr})` : ""} – ${conditionLabel(r.condition, !!r.cardId)}`;
      }),
      "",
      "Bilderna visar de exakta objekten.",
    ].join("\n");
    const description = input.description || (isGroup ? groupDescription : autoDescription);
    // En grupp har inget ENDA språk eller betyg att fylla Traderas egna fält med —
    // bara när alla kort delar språk följer det med; betyg lämnas till texten.
    const groupLanguage =
      isGroup && groupRows.every((r) => r.cardId && (r.card?.language ?? r.language) === (groupRows[0].card?.language ?? groupRows[0].language))
        ? (groupRows[0].card?.language ?? groupRows[0].language)
        : null;
    const groupAllSingles = isGroup && groupRows.every((r) => !!r.cardId);

    // Prisdomen bor HÄR, inte i klienten: en auktion utan utgångspris och en
    // Köp nu utan pris är båda annonser ingen kan köpa.
    const isAuction = input.listingType === "AUCTION";
    if (isAuction && input.startPriceKr == null) {
      throw new ServiceError(400, "Ange ett utgångspris för auktionen.");
    }
    if (!isAuction && input.priceKr == null) {
      throw new ServiceError(400, "Ange ett pris för annonsen.");
    }
    if (isAuction && input.priceKr != null && input.priceKr <= input.startPriceKr!) {
      throw new ServiceError(400, "Köp direkt-priset måste vara högre än utgångspriset.");
    }

    const { url, itemId } = await createTraderaListing({
      userId: me.traderaUserId,
      token: me.traderaToken,
      title,
      description,
      categoryId: traderaCategoryId(item.product?.category ?? null, isGroup ? groupAllSingles : isSingle),
      itemType: isAuction ? ITEM_TYPE_AUCTION : ITEM_TYPE_BUY_NOW,
      durationDays: isAuction
        ? (input.durationDays ?? DEFAULT_AUCTION_DURATION)
        : BUY_NOW_DURATION_DAYS,
      priceKr: input.priceKr,
      startPriceKr: isAuction ? input.startPriceKr : undefined,
      shipping: input.shippingOptions.map((o) => ({
        costKr: o.costKr,
        productId: o.productId,
        providerId: o.providerId,
        weightKg: o.weightKg,
      })),
      vatPercent: input.vatPercent,
      languageTerm: isGroup
        ? (groupLanguage ? traderaLanguageTerm(groupLanguage) : undefined)
        : isSingle
          ? traderaLanguageTerm(language)
          : undefined,
      gradingIssuerTerm: isGroup ? undefined : traderaGradingIssuer(input.gradingCompany ?? item.gradingCompany),
      gradeTerm: isGroup ? undefined : traderaGrade(input.grade ?? item.grade),
      images: input.imagesBase64.map(parseImage),
    });

    // Spara objektnr (→ sold-sync). Best-effort: annonsen är redan skapad, låt
    // aldrig detta fälla svaret. ⛔ Inköpspriset sätts INTE här längre — det är
    // portföljens fält och frågades i säljformuläret bara för att det råkade
    // ligga nära; den som säljer vill ange ett SÄLJpris (ägarbeslut 2026-09-07).
    // ⛔ ANNONSENS EXEMPLAR FÅR EGNA POSTER (2026-10-05). Ur ett köp med fler exemplar
    // än annonsen gäller delas just de ut till en egen post med annonsens nummer; resten
    // står kvar. `traderaQuantity` säger hur många exemplar posten har i annonsen —
    // sålt-synken drar av exakt så många. Förut skrevs numret på hela köpet, och annons
    // två ur samma köp skrev över den förstas (sålt-synken missade då en försäljning).
    if (itemId) {
      await prisma
        .$transaction(
          bundleRows.flatMap((r) => {
            const q = wanted.get(r.id)!;
            if (q >= r.quantity) {
              return [
                prisma.collectionItem.update({
                  where: { id: r.id },
                  data: { traderaItemId: itemId, traderaQuantity: r.quantity },
                }),
              ];
            }
            return [
              prisma.collectionItem.update({ where: { id: r.id }, data: { quantity: { decrement: q } } }),
              prisma.collectionItem.create({
                data: {
                  userId: r.userId,
                  cardId: r.cardId,
                  productId: r.productId,
                  quantity: q,
                  condition: r.condition,
                  language: r.language,
                  purchasePrice: r.purchasePrice,
                  purchaseDate: r.purchaseDate,
                  estimatedValue: r.estimatedValue,
                  gradingCompany: r.gradingCompany,
                  grade: r.grade,
                  notes: r.notes,
                  imageUrl: r.imageUrl,
                  customTitle: r.customTitle,
                  importId: r.importId,
                  portfolioId: r.portfolioId,
                  traderaItemId: itemId,
                  traderaQuantity: q,
                },
              }),
            ];
          })
        )
        .catch((e) => console.error("[tradera-sell] kunde inte spara annons-metadata:", e));
    }

    return jsonOk({ url });
  } catch (e) {
    // Tradera-API-fel (Error) → 502 med meddelande så användaren ser vad som hände.
    if (e instanceof Error && e.message.startsWith("Tradera ")) {
      return apiError(new ServiceError(502, e.message));
    }
    return apiError(e);
  }
}
