import { createRequire } from "node:module";
import { createElement, Fragment } from "react";
import { describe, expect, it } from "vitest";

/**
 * Recharts känner igen fragment med `react-is`. Med 18:ans `react-is` och React 19 ser den dem inte och
 * hoppar tyst över allt inuti: prisgrafens två stödlinjer (högsta och lägsta) försvann, utan fel någonstans
 * (hittat före Next 16-släppet 2026-12-25). `overrides` i package.json håller dem ihop.
 */
describe("recharts och react", () => {
  it("recharts egen react-is känner igen den här React-versionens fragment", () => {
    const fromRecharts = createRequire(createRequire(process.cwd() + "/package.json").resolve("recharts"));
    const { isFragment } = fromRecharts("react-is") as { isFragment(x: unknown): boolean };
    expect(isFragment(createElement(Fragment))).toBe(true);
  });
});
