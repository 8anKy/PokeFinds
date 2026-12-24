/**
 * Taket för antal poster per konto: /samling och exporten läser hela samlingen i minnet, så obegränsat
 * många rader hade låtit ett enda gratiskonto fylla webbprocessen.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  count: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    collectionItem: { count: m.count, findFirst: m.findFirst, create: m.create, update: m.update },
    product: { findUnique: async () => ({ id: "prod-1", cardId: null }) },
    $transaction: m.transaction,
  },
}));

import { addCollectionItem, importCollectionRows } from "@/services/collection";
import { commitImport } from "@/services/collection-import";
import { COLLECTION_MAX_ROWS } from "@/services/collection-cap";

const FULL = { status: 409, message: "Samlingen är full. Taket är 20 000 poster." };

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.findFirst.mockResolvedValue(null);
});

describe("taket för antal poster", () => {
  it("släpper in den sista posten men inte nästa", async () => {
    m.count.mockResolvedValue(COLLECTION_MAX_ROWS - 1);
    await addCollectionItem("u1", { productId: "prod-1" });
    expect(m.create).toHaveBeenCalledTimes(1);

    m.count.mockResolvedValue(COLLECTION_MAX_ROWS);
    await expect(addCollectionItem("u1", { productId: "prod-1" })).rejects.toMatchObject(FULL);
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it("stackning på en befintlig post går även när samlingen är full, utan att räkna", async () => {
    m.count.mockResolvedValue(COLLECTION_MAX_ROWS);
    m.findFirst.mockResolvedValue({ id: "item-1", quantity: 1 });
    await addCollectionItem("u1", { productId: "prod-1" });
    expect(m.update).toHaveBeenCalledTimes(1);
    expect(m.count).not.toHaveBeenCalled();
  });

  it("båda importvägarna nekar hela filen när den inte ryms — aldrig en halv import", async () => {
    m.count.mockResolvedValue(COLLECTION_MAX_ROWS - 1);
    await expect(importCollectionRows("u1", [{ name: "Pikachu" }, { name: "Mew" }])).rejects.toMatchObject(FULL);
    const item = {
      row: 1, name: "Pikachu", cardId: null, productId: null, quantity: 1, condition: null, language: null,
      purchasePrice: null, purchaseDate: null, estimatedValue: null, gradingCompany: null, grade: null, notes: null,
    };
    await expect(
      commitImport("u1", { fileName: "a.csv", fingerprint: "f", source: "generic", items: [item, { ...item, row: 2 }] })
    ).rejects.toMatchObject(FULL);
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

describe("ingen väg runt taket", () => {
  /** Skapar rader utan tak, med skäl. ⛔ Ny rad här bara om vägen inte går att upprepa gratis. */
  const EXEMPT: Record<string, string> = {
    "app/api/tradera/sell/route.ts": "delar en befintlig post i två, högst en gång per publicerad annons",
  };

  it("varje skrivning av nya poster i src/ går genom assertCollectionRoom", () => {
    const root = path.resolve(__dirname, "../../src");
    const writers: Record<string, { writes: number; checks: number }> = {};
    for (const entry of readdirSync(root, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(entry)) continue;
      const code = readFileSync(path.join(root, entry), "utf8");
      const writes = code.match(/collectionItem\s*\.\s*(create|createMany|createManyAndReturn|upsert)\(/g)?.length ?? 0;
      if (writes === 0) continue;
      const checks = code.match(/await assertCollectionRoom\(/g)?.length ?? 0;
      writers[entry.replaceAll("\\", "/")] = { writes, checks };
    }
    // Känner testet igen de vägar som finns? Annars letar det efter fel text.
    expect(Object.keys(writers)).toEqual(
      expect.arrayContaining(["services/collection.ts", "services/collection-import.ts", "app/api/scanner/confirm/route.ts"])
    );
    for (const [file, { writes, checks }] of Object.entries(writers)) {
      if (file in EXEMPT) continue;
      expect(checks, `${file} skapar poster utan tak`).toBeGreaterThanOrEqual(writes);
    }
  });
});
