import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { apiError, jsonOk } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { sendMail } from "@/lib/mailer";
import { welcomeEmail } from "@/emails/templates";
import { redeemInviteForNewAccount } from "@/services/invites";
import { INVITE_COOKIE } from "@/lib/invite-link";
import { evaluateSignupCode, type SignupCodeVerdict } from "@/lib/signup-code";
import { authError, type AuthErrorCode } from "@/lib/auth-errors";
import { CREATOR_REF_COOKIE } from "@/lib/creator-ref";
import { resolveCreatorCode } from "@/services/creator-codes";
import { signupBonusUntil, signupCampaignFromEnv } from "@/lib/signup-campaign";
import { readDeviceId } from "@/lib/guest-device";
import { signupPlatformFrom } from "@/lib/signup-platform";
import { cleanDisplayName, isReservedDisplayName } from "@/lib/display-name";

export const dynamic = "force-dynamic";

const schema = z.object({
  name: z
    .string()
    .transform(cleanDisplayName)
    .pipe(z.string().min(2, "Namnet måste vara minst 2 tecken.").max(80)),
  email: z.string().trim().email("Ogiltig e-postadress.").max(254, "Ogiltig e-postadress."),
  password: z.string().min(8, "Lösenordet måste vara minst 8 tecken.").max(128),
  // Koden från "Skicka kod"-steget (/api/auth/register/send-code) — beviset på
  // att adressen är användarens egen. Utan giltig kod skapas inget konto.
  code: z.string().trim().regex(/^\d{6}$/, "Ange den 6-siffriga koden från mejlet."),
  // Inbjudningskod (#10) — valfri; ogiltig/använd kod ignoreras tyst
  // (registreringen ska aldrig stoppas av en dålig kod).
  invite: z.string().trim().max(64).optional(),
});

/** Kodens dom → felkod. Texten bor i `Auth.serverErrors` (se lib/auth-errors). */
const CODE_ERRORS: Record<Exclude<SignupCodeVerdict, "ok">, AuthErrorCode> = {
  missing: "codeMissing",
  expired: "codeExpired",
  locked: "codeLocked",
  wrong: "codeWrong",
};

export async function POST(req: NextRequest) {
  try {
    const { ok } = await rateLimit(`register:${clientIp(req)}`, 5, 15 * 60 * 1000);
    if (!ok) {
      return NextResponse.json(
        authError("rateLimited"),
        { status: 429 }
      );
    }

    const { name, email, password, code, invite } = schema.parse(await req.json());
    const normalizedEmail = email.toLowerCase();

    // `field` låter klienten fästa felet vid rätt fält. Send-code gör samma
    // kontroller FÖRE koden skickas — de här är facit vid skapandet och fångar
    // bara racet där namnet/adressen togs mellan kodutskicket och submit.
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return NextResponse.json(
        authError("emailTaken", "email"),
        { status: 409 }
      );
    }

    // Ett namn som ser ut som Scoutr självt räknas som upptaget (lib/display-name.ts).
    const nameTaken =
      isReservedDisplayName(name) ||
      (await prisma.user.findFirst({
        where: { name: { equals: name, mode: "insensitive" } },
        select: { id: true },
      }));
    if (nameTaken) {
      return NextResponse.json(
        authError("nameTaken", "name"),
        { status: 409 }
      );
    }

    // E-postägarskapet bevisas FÖRE kontot skapas. Koden kontrolleras EFTER
    // namn-/adresskollarna ovan så att ett upptaget namn inte bränner ett av
    // kodens fem försök; den förbrukas (raderas) först när kontot faktiskt
    // skapats, så användaren kan rätta andra fält utan att begära ny kod.
    const verification = await prisma.signupVerification.findUnique({
      where: { email: normalizedEmail },
    });
    const verdict = evaluateSignupCode(verification, code, new Date());
    if (verdict !== "ok") {
      if (verdict === "wrong") {
        await prisma.signupVerification.update({
          where: { email: normalizedEmail },
          data: { attempts: { increment: 1 } },
        });
      }
      return NextResponse.json(authError(CODE_ERRORS[verdict]), { status: 400 });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Kreatörsattribution: koden kommer från `fo_ref`-cookien som middleware satte
    // när besökaren klickade på kreatörens `?ref=`-länk (upp till 30 dygn sedan).
    // Läses SERVER-side ur cookien, aldrig ur klientens body — annars kan vilken
    // POST som helst tillskriva sig ett konto och kreatörsutbetalningarna blir
    // fritt redigerbara. Okänd/avstängd kod ⇒ null ⇒ kontot skapas som organiskt.
    const creatorCode = await resolveCreatorCode(req.cookies.get(CREATOR_REF_COOKIE)?.value);

    // Lanseringskampanj: gratis Pro till alla som registrerar sig inom fönstret.
    // ⛔ INERT utan SIGNUP_BONUS_UNTIL — se lib/signup-campaign.ts. Gåvan gäller
    // ALLA nya konton, inte bara kreatörsvärvade: erbjudandet annonseras utan kod
    // ("registrera dig före den X"), så det vore fel att neka någon som hörde talas
    // om det på annat håll. Bevakningen av VILKEN kreatör som levererade sköts av
    // creatorCodeId ovan och påverkas inte av gåvan.
    const bonusUntil = signupBonusUntil(signupCampaignFromEnv(), new Date());

    // Koden ÄR bekräftelsen → kontot föds verifierat. Länk-flödet
    // (verificationToken + /verifiera) finns kvar enbart för gamla konton.
    const user = await prisma.user.create({
      data: {
        name,
        email: normalizedEmail,
        passwordHash,
        emailVerifiedAt: new Date(),
        creatorCodeId: creatorCode?.id ?? null,
        attributedAt: creatorCode ? new Date() : null,
        bonusProUntil: bonusUntil,
        signupPlatform: signupPlatformFrom(req.headers.get("user-agent"), readDeviceId(req.headers)),
      },
      select: { id: true, name: true, email: true },
    });

    // Förbrukad — deleteMany är idempotent om två flikar tävlade (unikt e-post-
    // index på User avgjorde redan vinnaren ovan).
    await prisma.signupVerification.deleteMany({ where: { email: normalizedEmail } });

    // Inbjudan (#10): förbruka koden mot det NYA kontot (registrering är enda
    // inlösningsvägen). Engångs + atomär i redeemInviteAtRegistration. Kontot
    // föds bekräftat, så vännens belöning krediteras direkt — nya konton når
    // aldrig /api/auth/verify, som var den gamla krediteringspunkten.
    // Personlig länk (/i/<kod>) ligger i en cookie som middleware satte; en
    // explicit engångskod ur formuläret går före.
    await redeemInviteForNewAccount(user.id, [invite, req.cookies.get(INVITE_COOKIE)?.value]);

    // Välkomstmejlet är trevligt, inte funktionellt: eget try, påverkar inte svaret.
    try {
      await sendMail({ to: user.email, ...welcomeEmail(user.name) });
    } catch (mailError) {
      console.error(`[register] Välkomstmejlet till ${user.email} gick inte att skicka:`, mailError);
    }

    return jsonOk({ message: "Kontot har skapats. Välkommen till Scoutr!" }, { status: 201 });
  } catch (e) {
    return apiError(e);
  }
}
