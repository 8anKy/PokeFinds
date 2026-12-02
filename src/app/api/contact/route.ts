import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { sendMail } from "@/lib/mailer";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/contact — "Eller skriv direkt" på Mer → Kontakt (2026-12-02, canvasens design).
 * Mejlet går till vår inkorg med avsändarens adress som svarsadress, så ett svar i Gmail
 * når hen direkt. Inget sparas i databasen.
 *
 * ⛔ BARA INLOGGADE: ett öppet formulär som skickar mejl är en spamkanon. Gästen har
 * e-post- och Discord-raderna. ⛔ Fem meddelanden per dygn och konto.
 * Svaren är koder, inte text — klienten visar sin egen översatta rad.
 */
const bodySchema = z.object({ message: z.string().trim().min(2).max(4000) });

const INBOX = process.env.CONTACT_INBOX || "hej@scoutr.se";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function POST(req: Request) {
  const session = await auth();
  const user = session?.user;
  if (!user?.email) return NextResponse.json({ code: "AUTH" }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ code: "INVALID" }, { status: 400 });
  const limit = await rateLimit(`contact:${user.id}`, 5, 24 * 60 * 60 * 1000);
  if (!limit.ok) return NextResponse.json({ code: "RATE" }, { status: 429 });

  const message = parsed.data.message;
  const ua = req.headers.get("user-agent") ?? "";
  const from = `${user.name ?? "Användare"} <${user.email}>`;
  try {
    await sendMail({
    to: INBOX,
    replyTo: user.email,
    subject: `Kontakt från appen: ${user.name ?? user.email}`,
    text: `${message}\n\n— ${from}\nKonto: ${user.id}\n${ua}`,
    html: `<p style="white-space:pre-wrap">${escapeHtml(message)}</p><hr><p>${escapeHtml(from)}<br>Konto: ${escapeHtml(user.id)}<br><small>${escapeHtml(ua)}</small></p>`,
    });
  } catch (e) {
    console.error("[contact] kunde inte skicka:", e);
    return NextResponse.json({ code: "SEND" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
