/**
 * CardTrader-bildproxyn: varje nytt filnamn är en hämtning hos CardTrader. Taket och missminnet finns för
 * att de inte ska spärra vår adress (lib/public-limit.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/queue", () => ({ getRedis: () => null }));
vi.mock("@/lib/auth", () => ({ AuthError: class extends Error {} }));

import { GET } from "@/app/api/ct-image/[blueprintId]/route";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const get = (id: string, f: string, ip: string | null = "81.230.20.1") =>
  GET(new Request(`https://scoutr.se/api/ct-image/${id}?f=${f}`, { headers: ip ? { "x-forwarded-for": ip } : {} }), {
    params: Promise.resolve({ blueprintId: id }),
  });

describe("/api/ct-image", () => {
  it("en träff är som förut: bilden, cachad i ett år", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    const res = await get("1", "ok.jpg");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  });

  it("en äkta 404 minns vi — samma fil frågas inte om", async () => {
    fetchMock.mockImplementation(async () => new Response("nej", { status: 404 }));
    expect((await get("2", "saknas.jpg")).status).toBe(404);
    expect((await get("2", "saknas.jpg")).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await get("3", "saknas.jpg"); // annat kort = annan nyckel
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("⛔ 5xx och nätfel minns vi INTE — då hade kortet stått bildlöst", async () => {
    fetchMock.mockImplementationOnce(async () => new Response("", { status: 503 }));
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    fetchMock.mockImplementationOnce(async () => new Response(new Uint8Array([1])));
    expect((await get("4", "hicka.jpg")).status).toBe(404);
    expect((await get("4", "hicka.jpg")).status).toBe(404);
    expect((await get("4", "hicka.jpg")).status).toBe(200);
  });

  it("över 600 hämtningar i minuten: 429 utan cache, och CardTrader frågas inte", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array([1])));
    for (let i = 0; i < 600; i++) expect((await get("5", `bild-${i}.jpg`, "81.230.20.2")).status).toBe(200);
    const res = await get("5", "en-till.jpg", "81.230.20.2");
    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(600);
    // En annan besökare får samma bild — 429:an bokfördes inte som miss.
    expect((await get("5", "en-till.jpg", "81.230.20.3")).status).toBe(200);
  });
});
