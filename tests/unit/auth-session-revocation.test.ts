/**
 * En inloggning ska kunna DÖ (2026-12-24): raderat konto eller återställt lösenord ⇒ ingen
 * session. Och bara då — ett databasfel får aldrig logga ut någon, och sessioner från före
 * ändringen (utan `loginAt`) gäller tills lösenordet faktiskt återställs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode, type JWT } from "next-auth/jwt";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  compare: vi.fn(),
  oauth: vi.fn(),
  session: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique: m.findUnique, update: m.update } } }));
vi.mock("bcryptjs", () => ({ default: { compare: m.compare } }));
vi.mock("@/services/oauth-account", () => ({ findOrCreateOAuthUser: m.oauth }));
vi.mock("@/services/invites", () => ({ isFirstReturn: () => false, creditInviteOnReturn: vi.fn() }));
vi.mock("@/lib/oauth-id-token", () => ({ verifyIdToken: async () => ({ provider: "google", subject: "s", name: "Anna" }) }));
// `auth()` läser cookien ur next/headers, som inte finns här. Med (req, res, options) körs den äkta.
vi.mock("next-auth", async (importActual) => {
  const actual = await importActual<typeof import("next-auth")>();
  return {
    ...actual,
    getServerSession: (...args: unknown[]) =>
      args.length === 1 ? m.session() : (actual.getServerSession as (...a: unknown[]) => unknown)(...args),
  };
});

import { getServerSession } from "next-auth";
import { authOptions, loginIsValid, loginStillValid, requireEntitledUser, requireRole } from "@/lib/auth";

const SECRET = "test-secret-for-revocation";
const HOUR = 60 * 60 * 1000;
const DB_ERROR = "Invalid `prisma.user.findUnique()` invocation: Can't reach database server at `ep-hemlig.neon.tech`";

const row = {
  id: "u1",
  email: "a@b.se",
  name: "Anna",
  role: "ADMIN",
  planTier: "PREMIUM",
  bonusProUntil: null,
  stripeProUntil: null,
  onboardingCompleted: true,
  lastSeenAt: new Date(),
  appPlatform: null,
  sessionsValidFrom: null as Date | null,
};
const staleToken = {
  id: "u1",
  name: "Anna",
  email: "a@b.se",
  role: "ADMIN",
  planTier: "PREMIUM",
  bonusProUntil: null,
  stripeProUntil: null,
  onboardingCompleted: true,
  refreshedAt: Date.now() - HOUR,
} as JWT;

/** Äkta NextAuth-läsning av en äkta cookie; `cookies` = det som /api/auth/session hade skrivit. */
async function readSession(token: JWT) {
  const value = await encode({ token, secret: SECRET });
  const set: string[] = [];
  const res = {
    getHeader: () => set,
    setHeader: (_: string, v: string[]) => void set.splice(0, set.length, ...v),
    setCookie: () => undefined,
  };
  const req = { headers: {}, cookies: { "next-auth.session-token": value } };
  const session = await (getServerSession as (...a: unknown[]) => Promise<unknown>)(req, res, authOptions);
  return { session, cookies: set };
}

type Authorize = (c: Record<string, string>) => Promise<unknown>;
const authorizeOf = (id: string) =>
  (authOptions.providers.find((x) => (x.options as { id?: string })?.id === id || x.id === id)!.options as { authorize: Authorize })
    .authorize;
const login = (email: string, password = "fel-lösenord") => authorizeOf("credentials")({ email, password });

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = SECRET;
  // mockClear: sedan Vitest 3 ger spyOn tillbaka samma spion, och anropen räknas annars ihop mellan testerna.
  vi.spyOn(console, "error").mockClear().mockImplementation(() => undefined);
  m.findUnique.mockReset().mockResolvedValue(row);
  m.update.mockReset().mockResolvedValue(row);
  m.compare.mockReset().mockResolvedValue(false);
  m.oauth.mockReset();
  m.session.mockReset();
});

describe("sessionen läses om", () => {
  it("raderat konto ⇒ ingen session, och cookien som skrivs bär varken id eller roll", async () => {
    m.findUnique.mockResolvedValue(null);
    const { session, cookies } = await readSession(staleToken);
    expect(session).toBeNull();
    const written = decodeURIComponent(cookies.join(";").match(/session-token=([^;]+)/)![1]);
    const token = await decode({ token: written, secret: SECRET });
    expect(token).toMatchObject({ revoked: true });
    expect(token?.id).toBeUndefined();
    expect(token?.role).toBeUndefined();
    // Den skrivna cookien fortsätter vara död, utan att fråga databasen igen.
    m.findUnique.mockClear();
    expect((await readSession(token!)).session).toBeNull();
    expect(m.findUnique).not.toHaveBeenCalled();
  });

  it("databasfel ⇒ personen är kvar inloggad och cookien raderas inte", async () => {
    m.findUnique.mockRejectedValue(new Error(DB_ERROR));
    const { session, cookies } = await readSession(staleToken);
    expect(session).toMatchObject({ user: { id: "u1", role: "ADMIN" } });
    expect(cookies.join(";")).not.toMatch(/session-token=;/);
  });

  it("gammal token utan loginAt gäller tills lösenordet återställs", async () => {
    expect((await readSession(staleToken)).session).toMatchObject({ user: { id: "u1" } });
    m.findUnique.mockResolvedValue({ ...row, sessionsValidFrom: new Date() });
    expect((await readSession(staleToken)).session).toBeNull();
  });

  it("återställning dödar äldre inloggningar men inte den nya", async () => {
    const reset = new Date(Date.now() - 2 * HOUR);
    m.findUnique.mockResolvedValue({ ...row, sessionsValidFrom: reset });
    expect((await readSession({ ...staleToken, loginAt: reset.getTime() - 1 })).session).toBeNull();
    expect((await readSession({ ...staleToken, loginAt: reset.getTime() + 1 })).session).not.toBeNull();
  });

  it("en nyss avstämd token avslöjas av databasen: sessionen bär loginAt, och loginIsValid frågar", async () => {
    const loginAt = Date.now() - HOUR;
    const { session } = await readSession({ ...staleToken, refreshedAt: Date.now(), loginAt });
    const user = (session as { user: { id: string; loginAt?: number } }).user;
    expect(user.loginAt).toBe(loginAt);
    expect(await loginIsValid(user)).toBe(true);
    m.findUnique.mockResolvedValue({ sessionsValidFrom: new Date() });
    expect(await loginIsValid(user)).toBe(false);
    m.findUnique.mockResolvedValue(null);
    expect(await loginIsValid(user)).toBe(false);
  });

  it("en ny inloggning stämplas med loginAt", async () => {
    const token = await authOptions.callbacks!.jwt!({ token: {}, user: row, trigger: "signIn" } as never);
    expect(token.loginAt).toBeGreaterThan(Date.now() - 5000);
    expect(loginStillValid(token.loginAt, null)).toBe(true);
  });
});

describe("requireRole och requireEntitledUser", () => {
  beforeEach(() => m.session.mockResolvedValue({ user: { id: "u1", role: "ADMIN", planTier: "PREMIUM", isPro: true } }));

  it("raderad admin ⇒ 401 trots rollen i token:en", async () => {
    m.findUnique.mockResolvedValue(null);
    await expect(requireRole("ADMIN")).rejects.toMatchObject({ status: 401 });
    await expect(requireEntitledUser()).rejects.toMatchObject({ status: 401 });
  });

  it("nedgraderad admin ⇒ 403 direkt", async () => {
    m.findUnique.mockResolvedValue({ role: "USER" });
    await expect(requireRole("ADMIN")).rejects.toMatchObject({ status: 403 });
  });

  it("riktig admin släpps in med rollen ur databasen", async () => {
    m.findUnique.mockResolvedValue({ role: "SUPERADMIN" });
    await expect(requireRole("ADMIN")).resolves.toMatchObject({ id: "u1", role: "SUPERADMIN" });
  });

  it("vanlig användare får 403 utan att databasen väcks", async () => {
    m.session.mockResolvedValue({ user: { id: "u2", role: "USER" } });
    await expect(requireRole("ADMIN")).rejects.toMatchObject({ status: 403 });
    expect(m.findUnique).not.toHaveBeenCalled();
  });
});

describe("lösenordsinloggningen", () => {
  it("samtidiga gissningar: bara tio prövas", async () => {
    m.findUnique.mockResolvedValue({ ...row, passwordHash: "h" });
    await Promise.all(Array.from({ length: 200 }, () => login("burst@b.se")));
    expect(m.compare).toHaveBeenCalledTimes(10);
  });

  it("rätt lösenord nollställer räknaren", async () => {
    m.findUnique.mockResolvedValue({ ...row, passwordHash: "h" });
    for (let i = 0; i < 9; i++) await login("flitig@b.se");
    m.compare.mockResolvedValue(true);
    for (let i = 0; i < 15; i++) expect(await login("flitig@b.se", "rätt")).toMatchObject({ id: "u1", role: "ADMIN" });
  });

  it("orimligt långa fält når varken räknaren eller databasen", async () => {
    expect(await login("a".repeat(250) + "@b.se")).toBeNull();
    expect(await login("a@b.se", "x".repeat(201))).toBeNull();
    expect(m.findUnique).not.toHaveBeenCalled();
  });

  it("databasfelets text stannar i loggen", async () => {
    m.findUnique.mockRejectedValue(new Error(DB_ERROR));
    expect(await login("db@b.se")).toBeNull();
    m.oauth.mockRejectedValue(new Error(DB_ERROR));
    expect(await authorizeOf("native-token")({ provider: "google", idToken: "t" })).toBeNull();
    const signIn = authOptions.callbacks!.signIn!({
      user: {},
      account: { provider: "google", providerAccountId: "s" },
      profile: { email: "a@b.se", email_verified: true },
    } as never);
    await expect(signIn).rejects.toThrow(/^OAuthCallback$/);
    expect(console.error).toHaveBeenCalledTimes(3);
  });
});
