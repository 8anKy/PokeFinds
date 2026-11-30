/**
 * En annons med flera OLIKA kort: rubriken som ryms hos Tradera och hur
 * försäljningsbeloppet delas på korten (ägarbeslut 2026-11-29).
 */
import { describe, expect, it } from "vitest";
import { TRADERA_TITLE_MAX, groupListingTitle, splitSaleAmount } from "@/lib/tradera-group";

describe("groupListingTitle", () => {
  it("räknar korten och namnger så många som ryms", () => {
    expect(groupListingTitle(["Eevee", "Sprigatito", "Talonflame ex"])).toBe(
      "3 kort: Eevee, Sprigatito, Talonflame ex"
    );
  });

  it("skriver +N i stället för att klippa ett namn mitt i", () => {
    const title = groupListingTitle(["Wishiwashi ex", "Zorua", "Growlithe", "Miraidon", "Swablu"]);
    expect(title.length).toBeLessThanOrEqual(TRADERA_TITLE_MAX);
    expect(title).toBe("5 kort: Wishiwashi ex, Zorua, Growlithe +2");
  });

  it("håller sig under gränsen även när första namnet är för långt", () => {
    const title = groupListingTitle(["A".repeat(80), "B"]);
    expect(title.length).toBeLessThanOrEqual(TRADERA_TITLE_MAX);
    expect(title).toBe("2 kort");
  });

  it("tål tomma namn", () => {
    expect(groupListingTitle([" ", ""])).toBe("Pokémon-kort");
  });

  it("kallar en grupp med en förseglad produkt i för objekt, inte kort", () => {
    expect(groupListingTitle(["Eevee", "Delta Reign Booster Bundle"], undefined, "objekt")).toBe(
      "2 objekt: Eevee, Delta Reign Booster Bundle"
    );
  });
});

describe("splitSaleAmount", () => {
  it("delar efter marknadsvärde och summan är exakt beloppet", () => {
    // 234 + 82 + 28 kr i värde, sålt för 300 kr
    const shares = splitSaleAmount(30_000, [
      { valueOre: 23_413, count: 1 },
      { valueOre: 8_205, count: 1 },
      { valueOre: 2_810, count: 1 },
    ]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(30_000);
    expect(shares[0]).toBeGreaterThan(shares[1]);
    expect(shares[1]).toBeGreaterThan(shares[2]);
    expect(shares).toEqual([20_402, 7_150, 2_448]);
  });

  it("räknar antalet: två exemplar väger dubbelt", () => {
    expect(splitSaleAmount(900, [
      { valueOre: 100, count: 2 },
      { valueOre: 100, count: 1 },
    ])).toEqual([600, 300]);
  });

  it("delar LIKA per exemplar när någon vara saknar värde", () => {
    expect(splitSaleAmount(1_000, [
      { valueOre: 99_999, count: 1 },
      { valueOre: null, count: 1 },
    ])).toEqual([500, 500]);
    expect(splitSaleAmount(900, [
      { valueOre: null, count: 2 },
      { valueOre: 50, count: 1 },
    ])).toEqual([600, 300]);
  });

  it("tappar aldrig ett öre i avrundningen", () => {
    const shares = splitSaleAmount(100, [
      { valueOre: 1, count: 1 },
      { valueOre: 1, count: 1 },
      { valueOre: 1, count: 1 },
    ]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(shares).toEqual([34, 33, 33]);
  });

  it("tom lista och nollbelopp", () => {
    expect(splitSaleAmount(500, [])).toEqual([]);
    expect(splitSaleAmount(0, [{ valueOre: 10, count: 1 }, { valueOre: 20, count: 1 }])).toEqual([0, 0]);
  });
});
