/** Pärmtaket håller även när samma konto skickar flera anrop på en gång. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rows: 1, create: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    portfolio: {
      findFirst: async () => ({ id: "std", name: "Min samling", isDefault: true, isPublic: false }),
      count: async () => m.rows,
      create: m.create,
    },
  },
}));

import { createPortfolio } from "@/services/portfolios";

beforeEach(() => {
  m.rows = 4;
  m.create.mockReset().mockImplementation(async ({ data }: { data: { name: string } }) => {
    m.rows++;
    return { id: `p${m.rows}`, ...data };
  });
});

describe("createPortfolio", () => {
  it("fem parallella anrop på den sista lediga platsen ger en pärm", async () => {
    const all = await Promise.allSettled(["a", "b", "c", "d", "e"].map((n) => createPortfolio("u1", true, n)));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect((all[1] as PromiseRejectedResult).reason).toMatchObject({ status: 429 });
  });

  it("låset släpps efteråt: nästa anrop får det riktiga svaret", async () => {
    await createPortfolio("u1", true, "Byten");
    await expect(createPortfolio("u1", true, "En till")).rejects.toMatchObject({ status: 403 });
    m.rows = 2;
    expect((await createPortfolio("u1", true, "Ledig plats")).name).toBe("Ledig plats");
  });
});
