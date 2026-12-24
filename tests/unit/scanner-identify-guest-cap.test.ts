/**
 * /api/scanner/identify: missar är gratis men får inte vara obegränsade, varken för gäster eller konton (motorn
 * tar ett kort i taget), och en bild motorn avvisat skickas inte en gång till i bakgrunden.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const requireEntitledUser = vi.hoisted(() => vi.fn());
const engine = vi.hoisted(() => ({ callEngine: vi.fn(), runEngineShadow: vi.fn(), recordShadow: vi.fn() }));

vi.mock("@/lib/queue", () => ({ getRedis: () => null }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({
  auth,
  requireEntitledUser,
  AuthError: class extends Error {},
}));
vi.mock("@/services/streak", () => ({ recordActivity: async () => null, withStreak: (r: unknown) => r }));
vi.mock("@/services/scanner/foil", () => ({ buildFoilDiagnostics: vi.fn() }));
vi.mock("@/services/scanner/guest-device", () => ({
  getGuestQuota: async () => ({ used: 0, limit: 10, remaining: 10 }),
  recordDeviceScan: vi.fn(),
}));
// En bild utan kort: aldrig en träff, alltså aldrig någon kvot.
vi.mock("@/services/scanner", () => ({
  getScannerQuota: async () => ({ used: 0, limit: 30, remaining: 30 }),
  identifyCard: async () => ({ provider: "motor", candidates: [], artCandidateIds: [], confidence: 0, model: null }),
  isIntroScan: async () => false,
  recordScanUsage: async () => "jobb-1",
}));
vi.mock("@/lib/scanner-engine-shadow", async (orig) => ({
  ...(await orig<typeof import("@/lib/scanner-engine-shadow")>()),
  ...engine,
  engineModeFor: () => true,
  applyLocalNumber: async (r: unknown) => r,
}));

import { POST } from "@/app/api/scanner/identify/route";

const scan = (ip: string | null, device: string = crypto.randomUUID()) =>
  POST(
    new Request("https://scoutr.se/api/scanner/identify", {
      method: "POST",
      headers: { "x-foilio-device": device, ...(ip ? { "x-forwarded-for": ip } : {}) },
      body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
    })
  );

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  auth.mockReset().mockResolvedValue(null);
  engine.callEngine.mockReset().mockResolvedValue({ best: null, candidates: [] });
  engine.runEngineShadow.mockReset();
  engine.recordShadow.mockReset().mockResolvedValue(undefined);
});

describe("gästens tak", () => {
  it("ett nytt enhets-id per anrop når motorn högst 60 gånger i minuten från samma adress", async () => {
    for (let i = 0; i < 60; i++) expect((await scan("81.230.40.1")).status).toBe(200);
    expect((await scan("81.230.40.1")).status).toBe(429);
    expect(engine.callEngine).toHaveBeenCalledTimes(60);
    expect((await scan("81.230.40.2")).status).toBe(200); // någon annan skannar som vanligt
  });

  it("samma enhet får 100 försök per dygn även när adressen är okänd", async () => {
    const device = crypto.randomUUID();
    for (let i = 0; i < 100; i++) expect((await scan(null, device)).status).toBe(200);
    expect((await scan(null, device)).status).toBe(429);
    expect(engine.callEngine).toHaveBeenCalledTimes(100);
    expect((await scan(null)).status).toBe(200); // en annan telefon berörs inte
  });

  it("inloggade har inget av gästens tak", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    requireEntitledUser.mockResolvedValue({ id: "u1", role: "USER", planTier: "FREE" });
    for (let i = 0; i < 110; i++) expect((await scan("81.230.40.3")).status).toBe(200);
  });
});

describe("kontots dygnstak", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  /** Skannar i 100 per minut, som en kortmatare, tills `n` är gjorda. Svarar hur många som gick igenom. */
  async function scans(n: number): Promise<number> {
    let ok = 0;
    for (let i = 0; i < n; i++) {
      if (i % 100 === 0) vi.setSystemTime(Date.now() + 61_000);
      if ((await scan(null)).status === 200) ok++;
    }
    return ok;
  }

  it("missar tar slut efter månadskvoten + 2 000 försök, och är tillbaka nästa dygn", async () => {
    auth.mockResolvedValue({ user: { id: "u3" } });
    requireEntitledUser.mockResolvedValue({ id: "u3", role: "USER", planTier: "FREE" });
    expect(await scans(2100)).toBe(30 + 2000);
    expect(engine.callEngine).toHaveBeenCalledTimes(30 + 2000);
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    expect((await scan(null)).status).toBe(200);
  });

  it("admin har inget dygnstak", async () => {
    auth.mockResolvedValue({ user: { id: "u4" } });
    requireEntitledUser.mockResolvedValue({ id: "u4", role: "ADMIN", planTier: "PREMIUM" });
    expect(await scans(2100)).toBe(2100);
  });
});

describe("skuggvägen", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "u2" } });
    requireEntitledUser.mockResolvedValue({ id: "u2", role: "USER", planTier: "FREE" });
  });

  it("en avvisad bild (4xx) skickas inte igen, men felet bokförs", async () => {
    engine.callEngine.mockResolvedValue({ error: "http-400" });
    await scan("81.230.40.4");
    expect(engine.runEngineShadow).not.toHaveBeenCalled();
    expect(engine.recordShadow.mock.calls[0]).toMatchObject(["jobb-1", { best: null, err: "http-400" }]);
  });

  it("en sovande motor får bilden igen i bakgrunden, som förut", async () => {
    for (const error of ["unreachable", "timeout", "http-502"]) {
      engine.callEngine.mockResolvedValue({ error });
      await scan("81.230.40.5");
    }
    expect(engine.runEngineShadow).toHaveBeenCalledTimes(3);
  });
});
