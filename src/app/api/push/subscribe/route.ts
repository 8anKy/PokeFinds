import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiError, jsonOk } from "@/lib/api";
import { AuthError, loginIsValid, requireUser } from "@/lib/auth";
import { ServiceError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * APNs (hex) och FCM ("id:APA91b…") ryms båda. ⛔ Knyt inte formen till `platform` och kräv ingen exakt
 * längd: en riktig token som avvisas betyder uteblivna larm, och det märks inte.
 */
const pushToken = z.string().regex(/^[A-Za-z0-9_:.-]{32,400}$/);

/** Telefoner per konto. Påhittade tokens gick annars att lägga till utan gräns, och varje larm skickas till alla. */
const MAX_TOKENS_PER_USER = 10;

const schema = z.object({
  token: pushToken.optional(),
  platform: z.string().max(20).default("ios"),
  error: z.string().max(2000).optional(),
});

/** Registrerar (eller flyttar) en enhets push-token, eller loggar ett registreringsfel. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    // En registrering per appstart och inloggning — 60 i timmen nås aldrig för hand.
    const { ok } = await rateLimit(`push-sub:${user.id}`, 60, 60 * 60 * 1000);
    if (!ok) throw new ServiceError(429, "För många förfrågningar — vänta en stund.");
    const { token, platform, error: rawError } = schema.parse(await req.json());
    // Texten kommer från klienten: utan radbrytningar går det inte att skriva egna rader i serverloggen.
    const error = rawError?.replace(/\p{Cc}+/gu, " ").slice(0, 500);
    if (error) {
      console.error(`[push] registrationError user=${user.id}: ${error}`);
      // Egen kolumn → clobbras inte av inställnings-PATCH:en (till skillnad från
      // ett fält i notificationSettings-JSON:en).
      await prisma.user.update({
        where: { id: user.id },
        data: { lastPushError: `${new Date().toISOString()} ${error}`.slice(0, 1900) },
      });
      return jsonOk({ ok: true });
    }
    if (!token) return jsonOk({ ok: true });
    // Appen registrerar sig vid varje start. En stulen telefon hade annars lagt tillbaka raden som
    // lösenordsåterställningen nyss tog bort, och fått ägarens notiser för alltid.
    if (!(await loginIsValid(user))) throw new AuthError(401, "Du måste vara inloggad.");
    await prisma.pushToken.upsert({
      where: { token },
      create: { token, platform, userId: user.id },
      update: { userId: user.id, platform },
    });
    // Behåll de nyaste. ⛔ Den som just registrerades räknas alltid med: `createdAt` sätts bara första
    // gången, så en telefon man haft länge hade annars kunnat falla ut.
    const old = await prisma.pushToken.findMany({
      where: { userId: user.id, token: { not: token } },
      orderBy: { createdAt: "desc" },
      skip: MAX_TOKENS_PER_USER - 1,
      select: { id: true },
    });
    if (old.length > 0) await prisma.pushToken.deleteMany({ where: { id: { in: old.map((t) => t.id) } } });
    return jsonOk({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}

/**
 * Utloggning: telefonen ska sluta få kontots notiser (chattar, larm). Bara den egna raden — en token som
 * hunnit flyttas till ett annat konto rörs inte.
 */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    const { token } = z.object({ token: pushToken }).parse(await req.json());
    await prisma.pushToken.deleteMany({ where: { token, userId: user.id } });
    return jsonOk({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
