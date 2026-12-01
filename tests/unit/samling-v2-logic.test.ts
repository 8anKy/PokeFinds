import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { draftDiffers, draftsFor, liveUnitValue, pickMovers, v2Price } from "@/app/[locale]/(portfolio)/samling/samling-v2-logic";
import type { CollectionRow } from "@/app/[locale]/(portfolio)/samling/collection-row";

const row = (over: Partial<CollectionRow> = {}): CollectionRow => ({
  id: "lot1",
  cardId: "c1",
  productId: null,
  name: "Eevee",
  slug: "eevee",
  imageUrl: null,
  setName: "Delta Reign",
  quantity: 1,
  condition: "NEAR_MINT",
  language: "EN",
  purchasePrice: 18000,
  purchaseDate: null,
  estimatedValue: 20000,
  gradingCompany: null,
  grade: null,
  notes: null,
  portfolioId: null,
  sealed: false,
  ...over,
});

describe("nya samlingen: belopp", () => {
  it("visar hela kronor från 100 kr och ören under det", () => {
    expect(v2Price(313596).replace(/\s/g, " ")).toBe("3 136 kr");
    expect(v2Price(8205).replace(/\s/g, " ")).toBe("82,05 kr");
    expect(v2Price(10000).replace(/\s/g, " ")).toBe("100 kr");
    expect(v2Price(null)).toBe("–");
  });
});

describe("nya samlingen: exemplar i kortets ark", () => {
  it("vecklar ut ett köp med antal 3 till tre exemplar i samma pärm", () => {
    const drafts = draftsFor([row({ quantity: 3, portfolioId: null })], "default");
    expect(drafts).toHaveLength(3);
    expect(new Set(drafts.map((d) => d.key)).size).toBe(3);
    expect(drafts.every((d) => d.portfolioId === "default" && d.price === "180" && !d.remove)).toBe(true);
  });

  it("ett orört exemplar räknas inte som ändrat, ett ändrat gör det", () => {
    const lot = row();
    const [d] = draftsFor([lot], "default");
    expect(draftDiffers(d, lot, "default")).toBe(false);
    expect(draftDiffers({ ...d, condition: "EXCELLENT" }, lot, "default")).toBe(true);
    expect(draftDiffers({ ...d, price: "" }, lot, "default")).toBe(true);
    expect(draftDiffers({ ...d, portfolioId: "other" }, lot, "default")).toBe(true);
    expect(draftDiffers({ ...d, remove: true }, lot, "default")).toBe(true);
  });
});

describe("nya samlingen: värdet följer skicket medan man ändrar", () => {
  it("räknar om ur NM-priset med skickets procent (tabellen från 100 kr)", () => {
    // 200 kr NM ⇒ Excellent 92 %, Played 38 %
    expect(liveUnitValue(row({ estimatedValue: 20000 }), { condition: "EXCELLENT", gradingCompany: "", grade: "" })).toBe(18400);
    expect(liveUnitValue(row({ estimatedValue: 20000 }), { condition: "PLAYED", gradingCompany: "", grade: "" })).toBe(7600);
  });

  it("använder den låga tabellen under 100 kr", () => {
    // 50 kr NM ⇒ Excellent 95 %
    expect(liveUnitValue(row({ estimatedValue: 5000 }), { condition: "EXCELLENT", gradingCompany: "", grade: "" })).toBe(4750);
  });

  it("går tillbaka till NM från ett sparat sämre skick", () => {
    // sparat Excellent 184 kr (92 % av 200) ⇒ Near Mint 200 kr
    expect(liveUnitValue(row({ condition: "EXCELLENT", estimatedValue: 18400 }), { condition: "NEAR_MINT", gradingCompany: "", grade: "" })).toBe(20000);
  });

  it("rör inte graderade eller förseglade poster, och aldrig ett okänt värde", () => {
    expect(liveUnitValue(row({ estimatedValue: 20000 }), { condition: "PLAYED", gradingCompany: "PSA", grade: "10" })).toBe(20000);
    expect(liveUnitValue(row({ estimatedValue: 20000, gradingCompany: "PSA", grade: "10" }), { condition: "PLAYED", gradingCompany: "", grade: "" })).toBe(20000);
    expect(liveUnitValue(row({ sealed: true, condition: "SEALED", estimatedValue: 78000 }), { condition: "NEAR_MINT", gradingCompany: "", grade: "" })).toBe(78000);
    expect(liveUnitValue(row({ estimatedValue: null }), { condition: "PLAYED", gradingCompany: "", grade: "" })).toBeNull();
  });
});

describe("samlingen: en yta, ingen gammal vy kvar", () => {
  const page = readFileSync(join(process.cwd(), "src/app/[locale]/(portfolio)/samling/page.tsx"), "utf8");
  const v2 = readFileSync(join(process.cwd(), "src/app/[locale]/(portfolio)/samling/samling-v2.tsx"), "utf8");

  it("sidan ritar bara nya vyn — för inloggad och för gäst", () => {
    expect(page).toContain("<SamlingV2");
    expect(page).toContain("if (!session?.user) return <SamlingGuest />;");
    expect(page).not.toMatch(/mobile-collection-grid|collection-client|portfolio-tabs|guest-portfolio|previewAllowedFor/);
  });

  it("telefonen har ingen sajtrubrik, bred skärm har den kvar", () => {
    expect(page).toContain("@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}");
  });

  it("nya vyn drar inte in databasen i klienten", () => {
    expect(v2).not.toMatch(/import \{[^}]*\} from "@\/services\//);
  });
});

describe("samlingen: top movers som betyder något", () => {
  it("ett kort för några kronor som gått upp 50 % visas inte", () => {
    // 3,37 kr i dag, +50 % ⇒ lyftet är drygt en krona
    expect(pickMovers([{ id: "a", value: 337, percent: 50 }])).toEqual([]);
  });

  it("kräver både 20 kr och 5 %, och störst lyft i kronor kommer först", () => {
    const out = pickMovers([
      { id: "litet", value: 10000, percent: 30 }, // +23 kr
      { id: "stort", value: 300000, percent: 6 }, // +170 kr
      { id: "lagprocent", value: 900000, percent: 2 }, // +176 kr men bara 2 %
      { id: "okant", value: null, percent: 80 },
    ]);
    expect(out.map((m) => m.id)).toEqual(["stort", "litet"]);
    expect(out[0].gain).toBe(16981);
  });

  it("visar högst två", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: String(i), value: 100000 * (i + 1), percent: 10 }));
    expect(pickMovers(many)).toHaveLength(2);
  });
});
