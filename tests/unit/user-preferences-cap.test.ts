/**
 * `User.preferences` läses vid varje visning av den offentliga profilen. Fria nycklar och
 * obegränsade strängar lät ett konto lägga en klump där som fällde processen från en länk.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ current: {} as Record<string, unknown>, update: vi.fn(), rateLimit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1" }), AuthError: class extends Error {} }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: async () => ({ preferences: m.current, notificationSettings: {}, role: "USER" }), update: m.update },
  },
}));
vi.mock("@/lib/discord-store-report", () => ({ deleteStoreReportFromDiscord: vi.fn() }));
vi.mock("@/lib/discord-market", () => ({ deleteMarketPostsFromDiscord: vi.fn() }));
vi.mock("@/lib/object-storage", () => ({ deleteUserImages: vi.fn(), deleteUserScanPhotos: async () => {} }));
vi.mock("@/services/discord-sync", () => ({ revokeDiscordRoles: vi.fn() }));
vi.mock("@/services/portfolios", () => ({ setAllPortfoliosPublic: vi.fn() }));
vi.mock("@/services/collection", () => ({ exportCollectionCsv: async () => "namn" }));
vi.mock("@/lib/tradera-seller-items", () => ({ TRADERA_SELLER_ITEMS_TAG: "t" }));
vi.mock("@/app/api/community/_shared/revalidate", () => ({ revalidateForum: vi.fn() }));

import { PATCH } from "@/app/api/users/me/route";
import { POST as onboarding } from "@/app/api/users/me/onboarding/route";
import { GET as gdprExport } from "@/app/api/users/me/export/route";
import { GET as csvExport } from "@/app/api/collection/export/route";
import { SCAN_PHOTO_CONSENT_KEY } from "@/lib/scan-photo-consent";

const send = (handler: (req: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://test.local/api", { method: "POST", body: JSON.stringify(body) }));
const saved = () => m.update.mock.calls.at(-1)![0].data.preferences;

beforeEach(() => {
  m.current = {};
  m.update.mockReset().mockResolvedValue({ id: "u1", planTier: "FREE", role: "USER" });
  m.rateLimit.mockReset().mockResolvedValue({ ok: true, remaining: 1 });
});

describe("PATCH /api/users/me", () => {
  it("sparar köpförfrågnings-reglaget och behåller det som redan står i raden", async () => {
    m.current = { favoriteSets: ["sv1"], [SCAN_PHOTO_CONSENT_KEY]: "2026-10-04T20:00:00.000Z" };
    expect((await send(PATCH, { preferences: { allowPurchaseRequests: false } })).status).toBe(200);
    expect(saved()).toEqual({ ...m.current, allowPurchaseRequests: false });
  });

  it("okända nycklar sållas bort utan fel, och samtycket går inte att smyga in", async () => {
    const res = await send(PATCH, {
      preferences: { x: "klump", allowPurchaseRequests: true, [SCAN_PHOTO_CONSENT_KEY]: "2026-01-01" },
    });
    expect(res.status).toBe(200);
    expect(saved()).toEqual({ allowPurchaseRequests: true });
  });

  it("samtyckesreglaget fungerar som förut", async () => {
    await send(PATCH, { scanPhotoConsent: true });
    expect(saved()[SCAN_PHOTO_CONSENT_KEY]).toMatch(/^\d{4}-/);
    m.current = { [SCAN_PHOTO_CONSENT_KEY]: "2026-10-04T20:00:00.000Z", allowPurchaseRequests: false };
    await send(PATCH, { scanPhotoConsent: false });
    expect(saved()).toEqual({ allowPurchaseRequests: false });
  });

  it("en kropp över 16 kB nekas innan något skrivs", async () => {
    expect((await send(PATCH, { preferences: { x: "a".repeat(20_000) } })).status).toBe(413);
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("POST /api/users/me/onboarding", () => {
  it("tar vanliga set-id:n men inga långa strängar", async () => {
    expect((await send(onboarding, { favoriteSets: ["sv3pt5", "me1"] })).status).toBe(200);
    expect(saved()).toEqual({ favoriteSets: ["sv3pt5", "me1"] });
    m.update.mockClear();
    expect((await send(onboarding, { favoriteSets: ["a".repeat(65)] })).status).toBe(400);
    expect((await send(onboarding, { favoriteSets: ["a".repeat(20_000)] })).status).toBe(413);
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("exporterna", () => {
  it("nekas med 429 över tio i timmen, GDPR-exporten räknad för sig", async () => {
    expect((await csvExport()).status).toBe(200);
    m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
    expect((await csvExport()).status).toBe(429);
    expect((await gdprExport()).status).toBe(429);
    const keys = m.rateLimit.mock.calls.map((c) => c.join(" "));
    expect(keys).toContain("collection-export:u1 10 3600000");
    expect(keys).toContain("gdpr-export:u1 10 3600000");
  });
});
