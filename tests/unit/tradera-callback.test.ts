/**
 * Tradera-kopplingen: en annan sajt ska inte kunna starta den, och callbackens värden
 * (som vem som helst kan skriva i en URL) ska prövas mot Tradera innan de sparas.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, findUnique, update } = vi.hoisted(() => {
  // Läses när modulerna laddas, alltså före importerna nedan.
  process.env.TRADERA_APP_ID = "123";
  process.env.TRADERA_APP_KEY = "app-nyckel";
  return { auth: vi.fn(), findUnique: vi.fn(), update: vi.fn() };
});
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique, update } } }));

import { GET as connect } from "@/app/api/tradera/connect/route";
import { GET as callback } from "@/app/api/tradera/callback/route";

const fetchMock = vi.fn();

function callbackReq(params: Record<string, string>, cookie = "tradera_connect=abc") {
  const url = new URL("https://scoutr.se/api/tradera/callback");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, { headers: cookie ? { cookie } : {} });
}

function connectReq(fetchSite?: string) {
  return new NextRequest("https://scoutr.se/api/tradera/connect", {
    headers: fetchSite ? { "sec-fetch-site": fetchSite } : {},
  });
}

const status = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("tradera");
const setCookie = (res: Response) => res.headers.get("set-cookie") ?? "";

const OK = { token: "hemlig-token", userId: "4321", exp: "2030-01-01T00:00:00" };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(new Response("[]", { status: 200 }));
  auth.mockReset().mockResolvedValue({ user: { id: "u1" } });
  findUnique.mockReset().mockResolvedValue({ traderaUserId: null });
  update.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("/api/tradera/connect", () => {
  it("knappen på vår egen sida går till Tradera och sätter kakan", async () => {
    const res = await connect(connectReq("same-origin"));
    expect(res.headers.get("location")).toContain("https://api.tradera.com/token-login");
    expect(setCookie(res)).toContain("tradera_connect=");
  });

  it("en äldre WebView utan headern släpps fram", async () => {
    const res = await connect(connectReq());
    expect(res.headers.get("location")).toContain("https://api.tradera.com/token-login");
  });

  it.each(["cross-site", "same-site", "none"])("%s får ingen kaka och landar på inställningarna", async (site) => {
    const res = await connect(connectReq(site));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/installningar/kopplingar");
    expect(setCookie(res)).toBe("");
  });
});

describe("/api/tradera/callback", () => {
  it("sparar paret när Tradera godkänner det, med samma anrop som sålt-synken", async () => {
    const res = await callback(callbackReq(OK));
    expect(status(res)).toBe("ansluten");
    expect(update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { traderaUserId: "4321", traderaToken: "hemlig-token", traderaTokenExpiresAt: new Date(OK.exp) },
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("https://api.tradera.com/v4/listings/seller-transactions?minTransactionDate=");
    expect(init.headers).toEqual({
      "X-App-Id": "123",
      "X-App-Key": "app-nyckel",
      "X-User-Id": "4321",
      "X-User-Token": "hemlig-token",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([400, 401, 403, 302])("HTTP %i från Tradera sparar ingenting", async (code) => {
    fetchMock.mockResolvedValue(new Response(null, { status: code }));
    expect(status(await callback(callbackReq(OK)))).toBe("fel-token");
    expect(update).not.toHaveBeenCalled();
  });

  it.each([500, 503, 429])("HTTP %i betyder 'försök igen', inte 'godkänt'", async (code) => {
    fetchMock.mockResolvedValue(new Response(null, { status: code }));
    expect(status(await callback(callbackReq(OK)))).toBe("fel-svarar-inte");
    expect(update).not.toHaveBeenCalled();
  });

  it("timeout och nätfel kopplar inte", async () => {
    fetchMock.mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    expect(status(await callback(callbackReq(OK)))).toBe("fel-svarar-inte");
    expect(update).not.toHaveBeenCalled();
  });

  it("byter inte ut ett annat redan kopplat konto, men förnyar samma", async () => {
    findUnique.mockResolvedValue({ traderaUserId: "9999" });
    expect(status(await callback(callbackReq(OK)))).toBe("fel-annat-konto");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();

    findUnique.mockResolvedValue({ traderaUserId: OK.userId });
    expect(status(await callback(callbackReq(OK)))).toBe("ansluten");
  });

  it("ogiltigt id eller datum ger ett besked i stället för en 500", async () => {
    expect(status(await callback(callbackReq({ ...OK, userId: "12a" })))).toBe("fel-token");
    expect(status(await callback(callbackReq({ ...OK, userId: "1234567890123" })))).toBe("fel-token");
    expect(status(await callback(callbackReq({ ...OK, exp: "abc" })))).toBe("fel-token");
    expect(fetchMock).not.toHaveBeenCalled();
    const { exp: _exp, ...utanDatum } = OK;
    expect(status(await callback(callbackReq(utanDatum)))).toBe("ansluten");
  });

  it("kräver kakan och förbrukar den vid varje utfall", async () => {
    const utanKaka = await callback(callbackReq(OK, ""));
    expect(status(utanKaka)).toBe("fel-ej-startad");
    expect(fetchMock).not.toHaveBeenCalled();

    const lyckad = await callback(callbackReq(OK));
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const nekad = await callback(callbackReq(OK));
    const utanToken = await callback(callbackReq({ userId: "4321" }));
    for (const res of [lyckad, nekad, utanToken]) {
      expect(setCookie(res)).toMatch(/tradera_connect=;.*Max-Age=0/);
      expect(setCookie(res)).toContain("Path=/api/tradera");
    }
  });

  it("tokenen hamnar aldrig i loggen", async () => {
    fetchMock.mockResolvedValue(new Response("nej", { status: 401 }));
    await callback(callbackReq(OK));
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(OK.token);
  });
});

describe("beskeden på inställningssidan", () => {
  it("varje ny felkod har en egen text på båda språken", () => {
    const root = resolve(__dirname, "../..");
    const sections = readFileSync(resolve(root, "src/app/[locale]/(app)/installningar/sections.tsx"), "utf8");
    const keys = {
      "fel-token": "traderaErrorRejected",
      "fel-svarar-inte": "traderaErrorUnavailable",
      "fel-annat-konto": "traderaErrorOtherAccount",
    };
    for (const [code, key] of Object.entries(keys)) {
      expect(sections).toContain(`"${code}": t("${key}")`);
      for (const locale of ["sv", "en"]) {
        const messages = JSON.parse(readFileSync(resolve(root, `messages/${locale}.json`), "utf8"));
        expect(messages.Settings[key], `${locale}: ${key}`).toBeTruthy();
      }
    }
  });
});
