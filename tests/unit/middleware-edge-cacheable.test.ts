import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// next-intl laddar "next/server" på ett sätt Vitest inte löser; provet gäller våra egna cookies.
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));

/**
 * Ett svar med Set-Cookie sparas aldrig i Railways edge. `fo_beta` skrevs till varje ny besökare och varje
 * bot från 2026-09-15 till 12-25, och ingen av deras sidor kunde sparas — tyst, allt annat fungerade.
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

async function visit(path: string, cookie?: string) {
  const { middleware } = await import("@/middleware");
  return middleware(
    new NextRequest(`https://scoutr.se${path}`, {
      headers: { "user-agent": UA, "accept-language": "sv-SE,sv;q=0.9", ...(cookie ? { cookie } : {}) },
    })
  );
}

describe("publika sidor går att spara i edge-cachen", () => {
  beforeEach(() => vi.stubEnv("COMMUNITY_V2_PUBLIC", "1"));
  afterEach(() => vi.unstubAllEnvs());

  it.each(["/sets", "/en/sets", "/produkter/ett-kort", "/forum"])("ny besökare på %s får ingen cookie", async (path) => {
    expect((await visit(path)).headers.get("set-cookie")).toBeNull();
  });

  it("med spaken av rensas en gammal fo_beta", async () => {
    vi.stubEnv("COMMUNITY_V2_PUBLIC", "0");
    expect((await visit("/sets", "fo_beta=1")).headers.get("set-cookie")).toMatch(/fo_beta=;/);
  });
});
