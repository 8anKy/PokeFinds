import { describe, expect, it } from "vitest";
import {
  WATCH_PERCENTS,
  headlinePriceOre,
  parseOwnTargetOre,
  percentTargetOre,
  pickForTarget,
} from "@/components/features/product-watch-target";

/**
 * Bevaka-arkets målpris (2026-12-01): procentvalen fyller bara i samma `targetPrice`
 * som arket alltid sparat. Går räkningen fel sparas ett annat pris än det arket visar.
 */
describe("percentTargetOre", () => {
  it("räknar från dagens pris och avrundar till hela kronor", () => {
    // 3 136 kr − 10 % = 2 822,40 kr → 2 822 kr (samma tal som i den godkända skissen).
    expect(percentTargetOre(313_600, 10)).toBe(282_200);
    expect(percentTargetOre(313_600, 5)).toBe(297_900);
    expect(percentTargetOre(313_600, 20)).toBe(250_900);
    expect(percentTargetOre(78_100, 20)).toBe(62_500);
  });

  it("öresbelopp i dagens pris ger ändå hela kronor", () => {
    expect(percentTargetOre(313_655, 10)! % 100).toBe(0);
  });

  it("erbjuds inte när målet inte hamnar under dagens pris", () => {
    // −5 % av 5 kr = 4,75 kr → 5 kr: ett mål på dagens pris hade larmat direkt.
    expect(percentTargetOre(500, 5)).toBeNull();
    expect(percentTargetOre(500, 20)).toBe(400);
    expect(percentTargetOre(100, 20)).toBeNull();
  });

  it("inget pris = inget procentval (0 kr är inget pris)", () => {
    for (const now of [null, undefined, 0, -100, Number.NaN]) {
      expect(percentTargetOre(now, 10)).toBeNull();
    }
  });
});

describe("pickForTarget", () => {
  it("inget målpris = varje prisfall", () => {
    expect(pickForTarget(null, 313_600)).toBe("every");
    expect(pickForTarget(undefined, null)).toBe("every");
  });

  it("ett sparat mål som är exakt ett procentvals pris visas som det valet", () => {
    for (const p of WATCH_PERCENTS) {
      expect(pickForTarget(percentTargetOre(313_600, p), 313_600)).toBe(p);
    }
  });

  it("allt annat är ett eget pris — även när dagens pris är okänt eller har rört sig", () => {
    expect(pickForTarget(250_000, 313_600)).toBe("own");
    expect(pickForTarget(282_200, null)).toBe("own");
    expect(pickForTarget(282_200, 300_000)).toBe("own");
  });
});

describe("parseOwnTargetOre", () => {
  it("kronor med komma, punkt eller mellanslag blir öre", () => {
    expect(parseOwnTargetOre("499")).toBe(49_900);
    expect(parseOwnTargetOre("499,50")).toBe(49_950);
    expect(parseOwnTargetOre("499.5")).toBe(49_950);
    expect(parseOwnTargetOre(" 3 000 ")).toBe(300_000);
  });

  it("tomt fält = inget målpris", () => {
    expect(parseOwnTargetOre("")).toBeNull();
    expect(parseOwnTargetOre("   ")).toBeNull();
  });

  it("inte ett tal, noll eller negativt är ogiltigt", () => {
    for (const s of ["abc", "0", "-5", "0,001", "12kr"]) {
      expect(parseOwnTargetOre(s), s).toBe("invalid");
    }
  });
});

describe("headlinePriceOre", () => {
  const offer = (price: number | null, stockStatus: string, url: string) => ({ price, stockStatus, url });

  it("lägst i lager vinner över ett lägre slutsålt pris", () => {
    expect(
      headlinePriceOre([
        offer(40_000, "OUT_OF_STOCK", "https://butik-a.se/products/x"),
        offer(45_000, "IN_STOCK", "https://butik-b.se/products/x"),
        offer(50_000, "IN_STOCK", "https://butik-c.se/products/x"),
      ])
    ).toBe(45_000);
  });

  it("inget i lager → lägst prissatt; inga priser → null", () => {
    expect(
      headlinePriceOre([
        offer(40_000, "OUT_OF_STOCK", "https://butik-a.se/products/x"),
        offer(null, "IN_STOCK", "https://butik-b.se/products/x"),
        offer(0, "IN_STOCK", "https://butik-c.se/products/x"),
      ])
    ).toBe(40_000);
    expect(headlinePriceOre([])).toBeNull();
    expect(headlinePriceOre([offer(null, "IN_STOCK", "https://butik-b.se/products/x")])).toBeNull();
  });

  it("en Tradera-annons slår aldrig ett Cardmarket-pris", () => {
    expect(
      headlinePriceOre([
        offer(20_000, "IN_STOCK", "https://www.tradera.com/item/1/2/x"),
        offer(31_000, "IN_STOCK", "https://www.cardmarket.com/en/Pokemon/Products/Singles/A/B?language=1"),
      ])
    ).toBe(31_000);
  });
});
