import { describe, expect, it } from "vitest";
import { onePieceGuidePrice, onePieceJpName, onePieceJpSealedPrice, onePieceSealedCategory } from "@/jobs/op-sealed-import";
import { onePieceSinglePrice } from "@/jobs/op-singles-import";
import { cardmarketOnePieceProductUrl } from "@/lib/marketplace-urls";

// Japansk One Piece (2026-12-05): leverantörens /one-piece-jp-rader.
describe("japansk One Piece", () => {
  it("namnet tappar språkmarkören", () => {
    expect(onePieceJpName("The Dominance of God JP")).toBe("The Dominance of God");
    expect(onePieceJpName("The World's Strongest Warriors Booster Box (Asia Region Legal)")).toBe("The World's Strongest Warriors Booster Box");
    expect(onePieceJpName("Egghead Crisis Booster Box (Asia Region Lega)")).toBe("Egghead Crisis Booster Box");
    expect(onePieceJpName("Carrying on his Will Booster (Non-English)")).toBe("Carrying on his Will Booster");
  });
  it("grossistlådor fälls även på japanska", () => {
    expect(onePieceSealedCategory(onePieceJpName("Heroines Edition Vol.2 Booster Box Case (Asia Region Legal)"))).toBeNull();
    expect(onePieceSealedCategory(onePieceJpName("500 Years into the Future (12x Booster Box) (Asia Region Legal)"))).toBeNull();
    expect(onePieceJpName("Starter Deck: Zoro & Sanji (Japanese) (Non-English)")).toBe("Starter Deck: Zoro & Sanji");
    expect(onePieceSealedCategory(onePieceJpName("Heroines Edition Vol.2 Booster Box (Asia Region Legal)"))).toBe("BOOSTER_BOX");
  });
  it("priset tas på japanska NM-From, aldrig det engelska", () => {
    const cm = { lowest_near_mint: null, lowest_near_mint_JP: 0.5, "30d_average": 0.4, "7d_average": 0.3, available_items: 10 };
    expect(onePieceSinglePrice(cm, "jp")).toEqual({ eur: 0.5, live: true });
    expect(onePieceSinglePrice(cm, "en")).toEqual({ eur: 0.3, live: false });
  });
  it("CM-länken filtrerar på japanska annonser", () => {
    expect(cardmarketOnePieceProductUrl(904923, "jp")).toContain("language=7");
    expect(cardmarketOnePieceProductUrl(904923)).toContain("language=1");
  });
  it("sealed-priset ur CM:s prisguide: lägsta annonsen, annars trenden som uppskattning", () => {
    // OP-17 Booster Box (JP), guiden 2026-12-05.
    expect(onePieceGuidePrice({ idProduct: 904795, low: 63, trend: 64.95, avg: 88.57 })).toEqual({ eur: 63, live: true });
    // En felprissatt annons långt under trenden blir aldrig priset.
    expect(onePieceGuidePrice({ idProduct: 1, low: 5, trend: 60 })).toEqual({ eur: 60, live: false });
    // OP-14 Booster Box (JP), guiden 2026-12-05: en låda för 26,98 € mot trend 64,46 €.
    expect(onePieceGuidePrice({ idProduct: 861763, low: 26.98, trend: 64.46, avg: 69.38 })).toEqual({ eur: 64.46, live: false });
    expect(onePieceGuidePrice({ idProduct: 1, low: null, trend: null, avg: null })).toBeNull();
    expect(onePieceGuidePrice(undefined)).toBeNull();
  });
  it("japansk sealed: leverantörens lowest_JP först, guiden bara när leverantören saknar pris", () => {
    // "Carrying on his Will Booster Box (Non-English)" hos leverantören 2026-12-05 (lowest_KR 97,98 ignoreras).
    const cm = { lowest: null, lowest_JP: 110, "30d_average": 114.73, available_items: 278 };
    expect(onePieceJpSealedPrice(cm, { idProduct: 844831, low: 97.98, trend: 112 })).toEqual({ eur: 110, live: true });
    // "(Asia Region Legal)" har prices: null ⇒ guiden.
    expect(onePieceJpSealedPrice(null, { idProduct: 904795, low: 63, trend: 64.95 })).toEqual({ eur: 63, live: true });
    // Utrop långt över snittet ⇒ snittet som uppskattning, aldrig guiden.
    expect(onePieceJpSealedPrice({ lowest_JP: 900, "30d_average": 110, available_items: 3 }, { idProduct: 1, low: 50, trend: 60 })).toEqual({ eur: 110, live: false });
  });
});
