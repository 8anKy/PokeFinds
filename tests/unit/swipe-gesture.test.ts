/**
 * Svep-besluten (flikar + bakåt) — rena funktioner, samma trösklar överallt.
 */
import { describe, expect, it } from "vitest";
import {
  AXIS_LOCK_PX,
  lockAxis,
  resolveBackSwipe,
  resolveTabSwipe,
  rubberBand,
} from "@/lib/swipe-gesture";
import {
  PAGE_ENTER_DURATION_MS,
  PAGE_UNDERLAY_DIM,
  PAGE_UNDERLAY_SHIFT,
  pageMotionTransition,
  swipeSettleDuration,
  underlayDimOpacity,
  underlayShiftPercent,
} from "@/lib/page-motion";

const W = 400;
const slow = (dx: number) => ({ dx, width: W, velocityPxPerMs: dx / 1000 });
const flick = (dx: number) => ({ dx, width: W, velocityPxPerMs: dx / 40 });

describe("lockAxis", () => {
  it("låser inte förrän fingret rört sig AXIS_LOCK_PX", () => {
    expect(lockAxis(AXIS_LOCK_PX - 1, AXIS_LOCK_PX - 1)).toBeNull();
    expect(lockAxis(0, 0)).toBeNull();
  });
  it("vågrätt när |dx| > |dy|, annars lodrätt (= native scroll)", () => {
    expect(lockAxis(20, 5)).toBe("x");
    expect(lockAxis(-20, 5)).toBe("x");
    expect(lockAxis(5, 20)).toBe("y");
    expect(lockAxis(10, 10)).toBe("y");
  });
});

describe("resolveTabSwipe", () => {
  const mid = { canPrev: true, canNext: true };

  it("långsamt drag förbi en fjärdedel av bredden byter flik", () => {
    expect(resolveTabSwipe({ ...slow(-(W / 4 + 1)), ...mid })).toBe(1);
    expect(resolveTabSwipe({ ...slow(W / 4 + 1), ...mid })).toBe(-1);
  });
  it("långsamt kort drag stannar", () => {
    expect(resolveTabSwipe({ ...slow(-(W / 4 - 1)), ...mid })).toBe(0);
    expect(resolveTabSwipe({ ...slow(60), ...mid })).toBe(0);
  });
  it("ett snärt räcker även om draget är kort — men inte ett mikroskopiskt", () => {
    expect(resolveTabSwipe({ ...flick(-60), ...mid })).toBe(1);
    expect(resolveTabSwipe({ ...flick(60), ...mid })).toBe(-1);
    expect(resolveTabSwipe({ ...flick(-20), ...mid })).toBe(0);
  });
  it("vid en kant stannar vi oavsett hur långt draget var", () => {
    expect(resolveTabSwipe({ ...slow(-W), canPrev: true, canNext: false })).toBe(0);
    expect(resolveTabSwipe({ ...slow(W), canPrev: false, canNext: true })).toBe(0);
  });
  it("motståndet vid kanten är en tredjedel av fingrets rörelse", () => {
    expect(rubberBand(90)).toBe(30);
    expect(rubberBand(-90)).toBe(-30);
  });
});

describe("resolveBackSwipe", () => {
  it("bara åt höger, förbi en fjärdedel eller som snärt", () => {
    expect(resolveBackSwipe(slow(W / 4 + 1))).toBe(true);
    expect(resolveBackSwipe(flick(60))).toBe(true);
    expect(resolveBackSwipe(slow(W / 4 - 1))).toBe(false);
    expect(resolveBackSwipe(slow(-W))).toBe(false);
    expect(resolveBackSwipe(flick(-60))).toBe(false);
  });
});

describe("sidövergångens landning", () => {
  it("ger ett halvt fullföljt svep mer tid än ett nästan färdigt", () => {
    expect(swipeSettleDuration(0.5, true)).toBeGreaterThan(
      swipeSettleDuration(0.9, true)
    );
  });

  it("ger en längre återfjädring ju längre sidan dragits", () => {
    expect(swipeSettleDuration(0.24, false)).toBeGreaterThan(
      swipeSettleDuration(0.05, false)
    );
  });

  it("klampar progress och delar samma kurva för öppning och landning", () => {
    expect(swipeSettleDuration(-1, false)).toBe(swipeSettleDuration(0, false));
    expect(swipeSettleDuration(2, true)).toBe(swipeSettleDuration(1, true));
    expect(pageMotionTransition("transform", PAGE_ENTER_DURATION_MS)).toContain("420ms");
  });

  it("håller ett godkänt halvsvep under en tredjedels sekund", () => {
    expect(swipeSettleDuration(0.5, true)).toBeLessThanOrEqual(260);
  });
});

describe("sidan under (parallax)", () => {
  it("ligger en fjärdedel åt vänster och nedtonad när vyn ovanpå täcker allt", () => {
    expect(PAGE_UNDERLAY_SHIFT).toBe(0.25);
    expect(underlayShiftPercent(0)).toBe(-25);
    expect(underlayDimOpacity(0)).toBe(PAGE_UNDERLAY_DIM);
  });

  it("står på plats och är ljus när vyn ovanpå är borta", () => {
    expect(underlayShiftPercent(1)).toBe(0);
    expect(Object.is(underlayShiftPercent(1), -0)).toBe(false);
    expect(underlayDimOpacity(1)).toBe(0);
  });

  it("följer fingret jämnt däremellan och klampar utanför", () => {
    expect(underlayShiftPercent(0.5)).toBe(-12.5);
    expect(underlayDimOpacity(0.5)).toBe(0.2);
    expect(underlayShiftPercent(-3)).toBe(-25);
    expect(underlayShiftPercent(7)).toBe(0);
  });
});
