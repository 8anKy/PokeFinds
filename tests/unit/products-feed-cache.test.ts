/**
 * /api/products/feed: svar som beror på VEM som frågar får aldrig bära en publik cache-header — edge-cachen
 * nycklar på URL:en och hade gett en Pro-lista till vem som helst. Och taket: bläddringen får inte stanna.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
const getExploreFeed = vi.fn();
vi.mock("@/lib/queue", () => ({ getRedis: () => null }));
vi.mock("@/lib/auth", () => ({ auth: () => auth(), AuthError: class extends Error {} }));
vi.mock("@/services/products", () => ({ getExploreFeed: (...a: unknown[]) => getExploreFeed(...a) }));

import { GET } from "@/app/api/products/feed/route";

const get = (qs: string, ip = "81.230.30.1") =>
  GET(new NextRequest(`https://scoutr.se/api/products/feed?${qs}`, { headers: { "x-forwarded-for": ip } }));

beforeEach(() => {
  auth.mockReset().mockResolvedValue(null);
  getExploreFeed.mockReset().mockResolvedValue({ items: [{ id: "p" }], total: 1, hasMore: false });
});

describe("cache-headern", () => {
  it("fynd-listan är privat, både för Pro och den tomma listan för alla andra", async () => {
    const guest = await get("sort=deals");
    expect(await guest.json()).toEqual({ items: [], total: 0, hasMore: false });
    expect(guest.headers.get("cache-control")).toBe("private, no-store");

    auth.mockResolvedValue({ user: { id: "u1", isPro: true } });
    const pro = await get("sort=deals");
    expect((await pro.json()).items).toHaveLength(1);
    expect(pro.headers.get("cache-control")).toBe("private, no-store");
  });

  it("adminsorteringen och det personliga lyftet är privata", async () => {
    expect((await get("sort=recently_added")).headers.get("cache-control")).toBe("private, no-store");
    auth.mockResolvedValue({ user: { id: "u1" } });
    expect((await get("sort=best_match")).headers.get("cache-control")).toBe("private, no-store");
  });

  it("den gemensamma katalogen cachas publikt som förut", async () => {
    expect((await get("sort=price_asc")).headers.get("cache-control")).toContain("public, max-age=120");
    expect((await get("sort=best_match")).headers.get("cache-control")).toContain("public, max-age=120");
  });
});

describe("taket", () => {
  it("bläddring når inte taket i vanlig användning (300 sidor på en minut)", async () => {
    for (let i = 0; i < 300; i++) expect((await get(`sort=price_asc&offset=${i * 24}`, "81.230.30.2")).status).toBe(200);
  });

  it("sökningen har en egen hink, och 429 cachas aldrig", async () => {
    for (let i = 0; i < 240; i++) await get(`query=ord${i}`, "81.230.30.3");
    const calls = getExploreFeed.mock.calls.length;
    const res = await get("query=ett-till", "81.230.30.3");
    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("no-store");
    // Dubblerad parameter: schemat läser den SISTA, taket får inte läsa den första.
    expect((await get("query=&query=ett-till", "81.230.30.3")).status).toBe(429);
    expect(getExploreFeed.mock.calls.length).toBe(calls);
    expect((await get("sort=price_asc", "81.230.30.3")).status).toBe(200);
  });
});
