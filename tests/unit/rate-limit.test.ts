/**
 * Hastighetsspärrens minne (2026-12-24): utgångna räknare ska bort, orimligt långa nycklar
 * får inte lagras, och en räknare som fortfarande gäller får ALDRIG kastas — annars går
 * lösenordsspärren att nollställa genom att fylla minnet med skräp.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _memorySize, clearRateLimit, peekRateLimit, rateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/queue", () => ({ getRedis: () => null }));

const MIN = 60_000;
let start = Date.now();

beforeEach(() => {
  // Varje test börjar långt efter det förra ⇒ alla gamla räknare har gått ut.
  start += 1000 * MIN;
  vi.useFakeTimers({ now: start });
});
afterEach(() => vi.useRealTimers());

describe("rateLimit", () => {
  it("räknar upp till taket och börjar om efter fönstret", async () => {
    expect((await rateLimit("a", 2, MIN)).ok).toBe(true);
    expect((await rateLimit("a", 2, MIN)).ok).toBe(true);
    expect((await rateLimit("a", 2, MIN)).ok).toBe(false);
    vi.setSystemTime(start + MIN + 1);
    expect((await rateLimit("a", 2, MIN)).ok).toBe(true);
  });

  it("påhittade nycklar försvinner ur minnet när de gått ut", async () => {
    for (let i = 0; i < 500; i++) await rateLimit(`skräp:${i}`, 1, 1000);
    expect(_memorySize()).toBeGreaterThanOrEqual(500);
    vi.setSystemTime(start + 2 * MIN);
    await rateLimit("ny", 1, 1000);
    expect(_memorySize()).toBe(1);
  });

  it("städningen rör aldrig en räknare som gäller, hur mycket skräp som än kommer", async () => {
    for (let i = 0; i < 10; i++) await rateLimit("login-fail:a@b.se", 10, 5 * MIN);
    for (let i = 0; i < 5000; i++) await rateLimit(`skräp:${i}`, 1, 1000);
    vi.setSystemTime(start + 2 * MIN);
    expect((await rateLimit("login-fail:a@b.se", 10, 5 * MIN)).ok).toBe(false);
  });

  it("långa nycklar fungerar som korta, utan att blandas ihop", async () => {
    const long = "login-fail:" + "a".repeat(1_000_000);
    await rateLimit(long, 10, MIN);
    await rateLimit(long, 10, MIN);
    expect(await peekRateLimit(long)).toBe(2);
    expect(await peekRateLimit(long + "b")).toBe(0);
    await clearRateLimit(long);
    expect(await peekRateLimit(long)).toBe(0);
  });
});
