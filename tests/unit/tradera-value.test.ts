import { describe, expect, it } from "vitest";
import { acceptTraderaValue, effectiveValueSource, parseValueSource } from "@/lib/tradera-value";

// Pro-växeln Cardmarket/Tradera i samlingen (ägarbeslut 2026-12-05).
describe("samlingens värdekälla", () => {
  it("okänt värde i kakan = Cardmarket", () => {
    expect(parseValueSource(undefined)).toBe("cardmarket");
    expect(parseValueSource("ebay")).toBe("cardmarket");
    expect(parseValueSource("tradera")).toBe("tradera");
  });
  it("Tradera bara för Pro — gratiskontot räknas alltid i Cardmarket", () => {
    expect(effectiveValueSource("tradera", true)).toBe("tradera");
    expect(effectiveValueSource("tradera", false)).toBe("cardmarket");
    expect(effectiveValueSource("cardmarket", true)).toBe("cardmarket");
  });
  it("få affärer långt från Cardmarket räknas inte; många affärer gör det", () => {
    // Rayquaza C LV.X på prod 2026-12-05: EN affär för 649 kr mot Cardmarket 10 621 kr.
    expect(acceptTraderaValue(64_900, 1, 1_062_100)).toBe(false);
    // Billigt kort: 15 kr på Tradera mot 0,22 kr hos Cardmarket, med 5 affärer = Traderas golv.
    expect(acceptTraderaValue(1_500, 5, 22)).toBe(true);
    // Två affärer nära Cardmarket duger.
    expect(acceptTraderaValue(9_000, 2, 10_000)).toBe(true);
    // Inget Cardmarket-värde: kräver tre affärer.
    expect(acceptTraderaValue(9_000, 2, null)).toBe(false);
    expect(acceptTraderaValue(9_000, 3, null)).toBe(true);
  });
});

