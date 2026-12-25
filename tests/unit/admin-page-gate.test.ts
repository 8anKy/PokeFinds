import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Varje adminsida kollar rollen SJÄLV, före sin första läsning. Layoutens redirect räcker inte: Next
 * renderar sidan parallellt och datan låg i svaret även utan inloggning (2026-12-24).
 */
const ROOT = "src/app/[locale]/(app)/admin";
const pages = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => /(^|[\\/])page\.tsx$/.test(f))
  .map((f) => join(ROOT, f));

describe("adminsidornas rollkoll", () => {
  it("hittar sidorna", () => expect(pages.length).toBeGreaterThanOrEqual(16));

  it.each(pages)("%s", (page) => {
    const src = readFileSync(page, "utf8");
    const body = src.slice(src.search(/export default async function/));
    const gate = body.search(/hasRole\(/);
    expect(gate).toBeGreaterThan(0);
    // Inget await före grinden utom själva sessionen och adressens egna värden (löften sedan Next 16).
    const before = body.slice(0, gate).match(/\bawait\b[^;]*/g) ?? [];
    expect(before.filter((a) => !/await (auth\(\)|props\.(searchParams|params)$)/.test(a.trim()))).toEqual([]);
  });
});
