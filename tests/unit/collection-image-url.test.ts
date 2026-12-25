/**
 * En posts bild får aldrig vara en adress användaren skrivit in själv: på en offentlig profil
 * hade den spårat besökarna (IP, enhet, tidpunkt).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  add: vi.fn(),
  patch: vi.fn(),
  list: vi.fn(),
  rateLimit: vi.fn(),
}));
vi.mock("@/lib/auth", () => {
  const user = async () => ({ id: "u1", planTier: "FREE", role: "USER" });
  return { requireUser: user, requireEntitledUser: user, AuthError: class extends Error {} };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/services/streak", () => ({ recordActivity: async () => null, withStreak: (r: Response) => r }));
vi.mock("@/services/giveaway", () => ({ markScanAdded: vi.fn() }));
vi.mock("@/services/collection", () => ({
  addCollectionItem: m.add,
  updateCollectionItem: m.patch,
  removeCollectionItem: vi.fn(),
  listCollection: m.list,
}));

import { GET, POST } from "@/app/api/collection/route";
import { PATCH } from "@/app/api/collection/[id]/route";

const EVIL = "https://evil.example/p.png";
const req = (method: string, body: unknown) =>
  new Request("http://test.local/api/collection", { method, body: JSON.stringify(body) });

beforeEach(() => {
  m.add.mockReset().mockResolvedValue({ id: "i1", cardId: null });
  m.patch.mockReset().mockResolvedValue({ id: "i1" });
  m.rateLimit.mockReset().mockResolvedValue({ ok: true, remaining: 1 });
});

describe("/api/collection tar ingen egen bildadress", () => {
  it("fältet sållas bort tyst — en gammal klient får inget fel", async () => {
    const post = await POST(req("POST", { productId: "p1", imageUrl: EVIL }));
    expect(post.status).toBe(201);
    expect(m.add.mock.calls[0][1]).not.toHaveProperty("imageUrl");

    const patch = await PATCH(req("PATCH", { quantity: 2, imageUrl: EVIL }), { params: Promise.resolve({ id: "i1" }) });
    expect(patch.status).toBe(200);
    expect(m.patch.mock.calls[0][2]).toEqual({ quantity: 2 });
  });

  it("en skur av tillägg nekas med 429, men taket ligger högt över skannerns slinga", async () => {
    await POST(req("POST", { productId: "p1" }));
    expect(m.rateLimit).toHaveBeenCalledWith("collection-add:u1", expect.any(Number), 60_000);
    expect(m.rateLimit.mock.calls[0][1]).toBeGreaterThanOrEqual(600);

    m.add.mockClear();
    m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
    expect((await POST(req("POST", { productId: "p1" }))).status).toBe(429);
    expect(m.add).not.toHaveBeenCalled();
  });
});

describe("GET /api/collection", () => {
  it("läser hela samlingen per anrop och har därför ett tak per konto", async () => {
    m.list.mockReset().mockResolvedValue([{ id: "i1" }]);
    expect(await (await GET()).json()).toEqual({ items: [{ id: "i1" }] });
    expect(m.rateLimit).toHaveBeenCalledWith("collection-list:u1", expect.any(Number), 60_000);

    m.list.mockClear();
    m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
    expect((await GET()).status).toBe(429);
    expect(m.list).not.toHaveBeenCalled();
  });
});
