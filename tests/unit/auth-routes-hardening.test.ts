/**
 * Kontovägarnas indata (2026-12-24): återställt lösenord stänger äldre inloggningar, namn
 * som utger sig för att vara Scoutr räknas som upptagna, och adressen har ett tak.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/db", () => ({ prisma: { user: m } }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "u1" }),
  hasRole: (role: string) => role !== "USER",
  AuthError: class extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true, remaining: 1 }) }));
vi.mock("@/lib/mailer", () => ({ sendMail: vi.fn() }));
vi.mock("@/services/invites", () => ({ redeemInviteForNewAccount: vi.fn() }));
vi.mock("@/lib/object-storage", () => ({ deleteUserImages: vi.fn(), deleteUserScanPhotos: vi.fn() }));
vi.mock("@/services/discord-sync", () => ({ revokeDiscordRoles: vi.fn() }));
vi.mock("@/services/portfolios", () => ({ setAllPortfoliosPublic: vi.fn() }));
vi.mock("@/lib/tradera-seller-items", () => ({ TRADERA_SELLER_ITEMS_TAG: "t" }));
vi.mock("@/app/api/community/_shared/revalidate", () => ({ revalidateForum: vi.fn() }));

import { POST as forgot } from "@/app/api/auth/forgot/route";
import { POST as register } from "@/app/api/auth/register/route";
import { POST as sendCode } from "@/app/api/auth/register/send-code/route";
import { POST as resend } from "@/app/api/auth/resend-verification/route";
import { POST as reset } from "@/app/api/auth/reset/route";
import { PATCH } from "@/app/api/users/me/route";

const ZWSP = String.fromCodePoint(0x200b);
const post = (body: unknown) =>
  new Request("http://localhost/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;

beforeEach(() => {
  m.findUnique.mockReset().mockResolvedValue(null);
  m.findFirst.mockReset().mockResolvedValue(null);
  m.update.mockReset().mockResolvedValue({ role: "USER", planTier: "FREE" });
});

describe("POST /api/auth/reset", () => {
  it("stänger alla äldre inloggningar när lösenordet byts", async () => {
    m.findUnique.mockResolvedValue({ id: "u1", resetTokenExpiresAt: new Date(Date.now() + 60_000) });
    const before = Date.now();
    expect((await reset(post({ token: "t", password: "nyttlösen" }))).status).toBe(200);
    const { data } = m.update.mock.calls[0][0];
    expect(data.sessionsValidFrom.getTime()).toBeGreaterThanOrEqual(before);
    expect(data.resetToken).toBeNull();
    // Notiserna skickas per konto: utan raden fortsätter en utslängd telefon visa dem.
    expect(data.pushTokens).toEqual({ deleteMany: {} });
  });

  it("återställning från kommandoraden gör samma sak", () => {
    const src = readFileSync("scripts/reset-password.ts", "utf8");
    expect(src).toMatch(/data: \{ passwordHash, sessionsValidFrom: new Date\(\), pushTokens: \{ deleteMany: \{\} \} \}/);
  });

  it("en ogiltig länk rör ingenting", async () => {
    expect((await reset(post({ token: "t", password: "nyttlösen" }))).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("namn vid registrering", () => {
  const base = { email: "a@b.se", password: "hemligt123", code: "123456" };

  it.each([
    ["send-code", sendCode],
    ["register", register],
  ])("%s: reserverat namn svarar som upptaget, fäst vid namnfältet", async (_, route) => {
    const res = await route(post({ ...base, name: `Scoutr Sup${ZWSP}port` }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "nameTaken", field: "name" });
  });

  it.each([
    ["send-code", sendCode],
    ["register", register],
  ])("%s: jämför det städade namnet, så en osynlig kopia är upptagen", async (_, route) => {
    m.findFirst.mockResolvedValue({ id: "annan" });
    expect((await route(post({ ...base, name: `Anna${ZWSP}` }))).status).toBe(409);
    expect(m.findFirst.mock.calls[0][0].where.name.equals).toBe("Anna");
  });

  it("bara osynliga tecken är inget namn", async () => {
    expect((await sendCode(post({ ...base, name: ZWSP.repeat(5) }))).status).toBe(400);
  });
});

describe("adressens längd", () => {
  it.each([
    ["forgot", forgot],
    ["resend-verification", resend],
    ["send-code", sendCode],
    ["register", register],
  ])("%s nekar en adress över 254 tecken före databasen", async (_, route) => {
    const domain = Array.from({ length: 5 }, () => "a".repeat(60)).join(".");
    const res = await route(post({ name: "Anna", password: "hemligt123", code: "123456", email: `a@${domain}.se` }));
    expect(res.status).toBe(400);
    expect(m.findUnique).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/users/me — namnet", () => {
  const current = { name: "Anna", role: "USER", planTier: "FREE", notificationSettings: {}, preferences: {} };
  const patch = (name: string) => PATCH(post({ name }));

  it("sparar det städade namnet", async () => {
    m.findUnique.mockResolvedValue(current);
    expect((await patch(` Bertil${ZWSP} `)).status).toBe(200);
    expect(m.update.mock.calls[0][0].data.name).toBe("Bertil");
  });

  it("reserverat namn ⇒ inget sparas", async () => {
    m.findUnique.mockResolvedValue(current);
    expect((await patch("Scoutr Info")).status).not.toBe(200);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("ett gammalt reserverat namn går att spara om, och teamet får heta så", async () => {
    m.findUnique.mockResolvedValue({ ...current, name: "Admin Kalle" });
    expect((await patch("Admin Kalle")).status).toBe(200);
    m.findUnique.mockResolvedValue({ ...current, role: "SUPERADMIN" });
    expect((await patch("Scoutr Info")).status).toBe(200);
  });
});
