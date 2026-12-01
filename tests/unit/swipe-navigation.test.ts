import { describe, expect, it } from "vitest";
import { swipeNavigationAllowed, WIDE_SCREEN_MIN_PX } from "@/lib/swipe-navigation";

/**
 * Glidet och bakåtsvepet hör till telefonen (ägarbeslut 2026-12-01). Felet som vaktas:
 * en BRED skärm med pekstöd fick telefonens sidbyte för att domen bara frågade efter touch.
 */
describe("swipeNavigationAllowed", () => {
  it("telefon med pekskärm: glid och svep", () => {
    expect(swipeNavigationAllowed({ widthPx: 390, coarsePointer: true, touchPoints: 5 })).toBe(true);
  });

  it("bred skärm med pekskärm: aldrig, oavsett pekförmåga", () => {
    expect(swipeNavigationAllowed({ widthPx: 1920, coarsePointer: false, touchPoints: 10 })).toBe(false);
    expect(swipeNavigationAllowed({ widthPx: 1280, coarsePointer: true, touchPoints: 10 })).toBe(false);
  });

  it("gränsen är layoutens lg-brytpunkt", () => {
    expect(WIDE_SCREEN_MIN_PX).toBe(1024);
    expect(swipeNavigationAllowed({ widthPx: 1023, coarsePointer: true, touchPoints: 1 })).toBe(true);
    expect(swipeNavigationAllowed({ widthPx: 1024, coarsePointer: true, touchPoints: 1 })).toBe(false);
  });

  it("smalt fönster med mus: ingen glid", () => {
    expect(swipeNavigationAllowed({ widthPx: 500, coarsePointer: false, touchPoints: 0 })).toBe(false);
  });

  it("WKWebView som rapporterar fin pekare men har touch: glid", () => {
    expect(swipeNavigationAllowed({ widthPx: 430, coarsePointer: false, touchPoints: 5 })).toBe(true);
  });
});
