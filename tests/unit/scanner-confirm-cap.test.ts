/** POST /api/scanner/confirm skriver en ny post per anrop, även för samma skanning — den får inte gå runt taken. */
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ count: vi.fn(), create: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1" }), AuthError: class extends Error {} }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/services/products", () => ({ getProductValues: async () => new Map() }));
vi.mock("@/services/scanner", () => ({ estimateCardValue: async () => 4_500 }));
vi.mock("@/lib/db", () => ({
  prisma: {
    scannerJob: { findUnique: async () => ({ id: "jobb-1", userId: "u1", result: {} }), update: vi.fn() },
    card: { findUnique: async () => ({ id: "kort-1" }) },
    collectionItem: { count: m.count, create: m.create },
  },
}));

import { POST } from "@/app/api/scanner/confirm/route";
import { COLLECTION_MAX_ROWS } from "@/services/collection-cap";

const confirm = () =>
  POST(
    new Request("https://scoutr.se/api/scanner/confirm", {
      method: "POST",
      body: JSON.stringify({ jobId: "jobb-1", cardId: "kort-1" }),
    })
  );

beforeEach(() => {
  m.count.mockReset().mockResolvedValue(0);
  m.create.mockReset().mockResolvedValue({ id: "i1" });
  m.rateLimit.mockReset().mockResolvedValue({ ok: true, remaining: 1 });
});

it("lägger till kortet som förut när det finns plats", async () => {
  const res = await confirm();
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ item: { id: "i1" } });
});

it("nekar när samlingen är full", async () => {
  m.count.mockResolvedValue(COLLECTION_MAX_ROWS);
  expect((await confirm()).status).toBe(409);
  expect(m.create).not.toHaveBeenCalled();
});

it("delar hastighetstak med POST /api/collection", async () => {
  await confirm();
  expect(m.rateLimit).toHaveBeenCalledWith("collection-add:u1", 1200, 60_000);
  m.create.mockClear();
  m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
  expect((await confirm()).status).toBe(429);
  expect(m.create).not.toHaveBeenCalled();
});
