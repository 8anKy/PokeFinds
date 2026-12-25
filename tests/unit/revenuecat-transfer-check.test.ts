/**
 * En flyttad app-prenumeration ger Pro bara om den fortfarande gäller — och ett uteblivet svar får aldrig
 * ta Pro från den som betalat. Kör den riktiga webhook-routen mot en låtsasdatabas.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const syncDiscordRoles = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/services/discord-sync", () => ({ syncDiscordRoles }));

import { POST } from "@/app/api/webhooks/revenuecat/route";
import { judgeSubscriber } from "@/app/api/webhooks/revenuecat/transfer-check";

const DAY = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString().replace(/\.\d+Z$/, "Z");
const subscriber = (premium: unknown) => ({ subscriber: { entitlements: premium === undefined ? {} : { premium } } });

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const send = (event: Record<string, unknown>) =>
  POST(
    new Request("https://scoutr.se/api/webhooks/revenuecat", {
      method: "POST",
      headers: { authorization: "hemlig" },
      body: JSON.stringify({ event }),
    })
  );
const transfer = () => send({ type: "TRANSFER", id: "e1", transferred_from: ["gammal"], transferred_to: ["ny"], environment: "PRODUCTION" });
const written = (id: string) => db.user.updateMany.mock.calls.find((c) => c[0].where.id === id)?.[0].data;
const logged = (id: string) => db.auditLog.create.mock.calls.find((c) => c[0].data.userId === id)?.[0].data.metadata;

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("REVENUECAT_WEBHOOK_AUTH", "hemlig");
  vi.stubEnv("REVENUECAT_SECRET_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_RC_IOS_KEY", "appl_test");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  fetchMock.mockReset();
  db.user.findUnique.mockReset().mockResolvedValue({ planTier: "FREE", proSince: null, trialEndsAt: null });
  db.user.updateMany.mockReset().mockResolvedValue({ count: 1 });
  db.auditLog.create.mockReset().mockResolvedValue({});
  syncDiscordRoles.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("TRANSFER", () => {
  it("utgången prenumeration: mottagaren får ingenting, och nekandet syns i loggen", async () => {
    answer(subscriber({ expires_date: iso(-40 * DAY), grace_period_expires_date: null }));
    expect((await transfer()).status).toBe(200);
    expect(written("ny")).toEqual({});
    expect(logged("ny")).toMatchObject({ from: "FREE", to: "FREE", willRenew: null, transferCheck: "expired" });
    expect(syncDiscordRoles).not.toHaveBeenCalledWith("ny", expect.anything());
    expect(written("gammal")).toMatchObject({ planTier: "FREE" });
  });

  it("aktiv prenumeration: Pro som förut, nu med riktigt slutdatum", async () => {
    const ends = iso(20 * DAY);
    answer(subscriber({ expires_date: ends, grace_period_expires_date: null }));
    await transfer();
    expect(written("ny")).toMatchObject({ planTier: "PREMIUM", rcWillRenew: true, rcExpiresAt: new Date(ends) });
    expect(logged("ny")).toMatchObject({ to: "PREMIUM", transferCheck: "active" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.revenuecat.com/v1/subscribers/ny");
    expect(init.headers.Authorization).toBe("Bearer appl_test");
    expect(fetchMock).toHaveBeenCalledTimes(1); // avsändaren frågas aldrig
  });

  it("en hemlig nyckel går före appens publika när den finns", async () => {
    vi.stubEnv("REVENUECAT_SECRET_KEY", "sk_test");
    answer(subscriber({ expires_date: iso(DAY) }));
    await transfer();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer sk_test");
  });

  it.each([
    ["RevenueCat svarar fel", () => answer({}, 500)],
    ["nyckeln nekas", () => answer({}, 401)],
    ["RevenueCat är nere", () => fetchMock.mockRejectedValue(new Error("timeout"))],
    ["ingen rättighet i svaret (sandbox, granskare)", () => answer(subscriber(undefined))],
    ["oläsbart datum", () => answer(subscriber({ expires_date: "snart" }))],
  ])("%s: Pro ges ändå, märkt som okontrollerat", async (_, arrange) => {
    arrange();
    await transfer();
    expect(written("ny")).toMatchObject({ planTier: "PREMIUM" });
    expect(logged("ny")).toMatchObject({ to: "PREMIUM", transferCheck: "unknown" });
  });

  it("den som redan har Pro förlorar det inte på en utgången flytt", async () => {
    db.user.findUnique.mockResolvedValue({ planTier: "PREMIUM", proSince: new Date(), trialEndsAt: null });
    answer(subscriber({ expires_date: iso(-DAY) }));
    await transfer();
    expect(written("ny")).toEqual({});
    expect(logged("ny")).toMatchObject({ from: "PREMIUM", to: "PREMIUM" });
  });

  it("vanliga köp och förnyelser frågar aldrig RevenueCat", async () => {
    for (const type of ["INITIAL_PURCHASE", "RENEWAL", "EXPIRATION"]) await send({ type, app_user_id: "ny", expiration_at_ms: Date.now() + DAY });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logged("ny")).not.toHaveProperty("transferCheck");
  });
});

describe("judgeSubscriber", () => {
  it("respit efter slutdatumet räknas som aktiv, och ett köp utan slutdatum går aldrig ut", () => {
    expect(judgeSubscriber(subscriber({ expires_date: iso(-DAY), grace_period_expires_date: iso(5 * DAY) })).verdict).toBe("active");
    expect(judgeSubscriber(subscriber({ expires_date: iso(-9 * DAY), grace_period_expires_date: iso(-DAY) })).verdict).toBe("expired");
    expect(judgeSubscriber(subscriber({ expires_date: null }))).toEqual({ verdict: "active", expiresAt: null });
  });

  it("skräp är okänt, aldrig utgånget", () => {
    for (const body of [null, {}, { subscriber: null }, "x", { subscriber: { entitlements: { annat: { expires_date: iso(-DAY) } } } }]) {
      expect(judgeSubscriber(body).verdict).toBe("unknown");
    }
  });
});
