import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RowSkipper } from "@/lib/skip-row";

describe("RowSkipper", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const alive = async () => 1;

  it("hoppar en trasig rad när databasen svarar", async () => {
    const s = new RowSkipper("t");
    await s.skip("Pikachu 58", new Error("Invalid `upsert()`\n\nUnable to fit integer value"), alive);
    expect(s.count).toBe(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toBe("[t] hoppar över Pikachu 58: Unable to fit integer value");
    expect(() => s.finish(4000)).not.toThrow();
    expect(vi.mocked(console.warn).mock.calls[0][0]).toMatch(/^::warning::/);
  });

  it("släpper igenom felet när databasen är nere", async () => {
    const s = new RowSkipper("t");
    const down = async () => {
      throw new Error("Can't reach database server");
    };
    await expect(s.skip("x", new Error("y"), down)).rejects.toThrow("Can't reach");
    expect(s.count).toBe(0);
  });

  it("blir rött när det är ett mönster, inte enstaka rader", async () => {
    const s = new RowSkipper("t");
    for (let i = 0; i < 90; i++) await s.skip(String(i), new Error("kolumnen saknas"), alive);
    expect(() => s.finish(4000)).toThrow("90 av 4000");
    expect(() => s.finish(100_000)).not.toThrow();
  });

  it("säger ingenting när allt gick", () => {
    new RowSkipper("t").finish(10);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
