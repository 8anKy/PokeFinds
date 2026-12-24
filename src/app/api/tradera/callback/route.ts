import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TRADERA_CONNECT_COOKIE } from "@/lib/tradera-auth";
import { verifyTraderaOwner } from "./verify";

export const dynamic = "force-dynamic";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

/**
 * Alla utgångar går till inställningarna med en statuskod i URL:en. Kakan förbrukas vid
 * varje utfall — låg den kvar kunde en smidd callback-länk använda den i 15 minuter till.
 */
function back(status: string) {
  const url = new URL("/installningar/kopplingar", APP_URL);
  url.searchParams.set("tradera", status);
  const res = NextResponse.redirect(url);
  res.cookies.set(TRADERA_CONNECT_COOKIE, "", { path: "/api/tradera", maxAge: 0 });
  return res;
}

/**
 * Accept URL för Tradera token-login (Option 3): Tradera lägger token/exp/userId
 * direkt i URL:en. Kräver "Display token on return URL" = PÅ i appinställningarna.
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  const token = req.nextUrl.searchParams.get("token");
  const exp = req.nextUrl.searchParams.get("exp");
  const traderaUserId = req.nextUrl.searchParams.get("userId");

  // ponytail: felkoden i URL:en (inte bara loggar) så vi kan diagnostisera utan
  // Railway-loggåtkomst — ta bort igen när flödet är verifierat i produktion.
  if (!session?.user) return back("fel-ingen-session");
  // Saknas token → "Display token on return URL" är troligen AV i appinställningarna.
  if (!token || !traderaUserId) return back("fel-ingen-token");
  // CSRF-vakt: kakan sätts bara av /api/tradera/connect. Utan den har användaren
  // inte själv startat kopplingen (t.ex. en smidd länk med någon annans token) →
  // avvisa istället för att binda kontot. Se connect/route.ts.
  if (!req.cookies.get(TRADERA_CONNECT_COOKIE)?.value) return back("fel-ej-startad");

  // Värdena kommer ur URL:en. Ett oläsbart datum fällde förut hela anropet i Prisma (500).
  const expiresAt = exp ? new Date(exp) : null;
  if (!/^\d{1,12}$/.test(traderaUserId) || (expiresAt && Number.isNaN(expiresAt.getTime()))) {
    return back("fel-token");
  }

  // Byt aldrig konto tyst: då hade nästa annons lagts ut på någon annans Tradera-konto.
  // Samma id får passera så en utgången token går att förnya.
  const current = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { traderaUserId: true },
  });
  if (current?.traderaUserId && current.traderaUserId !== traderaUserId) return back("fel-annat-konto");

  const owner = await verifyTraderaOwner(traderaUserId, token);
  if (owner !== "ok") return back(owner === "rejected" ? "fel-token" : "fel-svarar-inte");

  await prisma.user.update({
    where: { id: session.user.id },
    data: {
      traderaUserId,
      traderaToken: token,
      traderaTokenExpiresAt: expiresAt,
    },
  });
  return back("ansluten");
}
