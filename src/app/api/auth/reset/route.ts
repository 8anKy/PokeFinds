import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { apiError, jsonOk } from "@/lib/api";
import { hashToken } from "@/lib/tokens";
import { authError } from "@/lib/auth-errors";

export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().min(1, "Token saknas."),
  password: z.string().min(8, "Lösenordet måste vara minst 8 tecken.").max(128),
});

export async function POST(req: Request) {
  try {
    const { token, password } = schema.parse(await req.json());

    // DB håller bara hashen (se forgot-route) → hasha den inkommande råtoken innan uppslag.
    const user = await prisma.user.findUnique({ where: { resetToken: hashToken(token) } });
    if (!user || !user.resetTokenExpiresAt || user.resetTokenExpiresAt < new Date()) {
      return NextResponse.json(
        authError("resetLinkInvalid"),
        { status: 400 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        resetToken: null,
        resetTokenExpiresAt: null,
        // Loggar ut alla andra enheter: den som återställer gör det ofta för att någon
        // annan är inne, och cookien förnyas annars så länge den används.
        sessionsValidFrom: new Date(),
        // Notiserna skickas per konto och bryr sig inte om sessionen: en utslängd telefon hade
        // annars fortsatt visa chattmeddelanden. Den egna telefonen registreras vid inloggningen.
        pushTokens: { deleteMany: {} },
      },
    });

    return jsonOk({ message: "Ditt lösenord har uppdaterats. Du kan nu logga in." });
  } catch (e) {
    return apiError(e);
  }
}
