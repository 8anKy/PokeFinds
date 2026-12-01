import { describe, expect, it } from "vitest";
import {
  GUEST_COLLECTION_MAX,
  addGuestItems,
  guestCollectionTotals,
  guestImportBody,
  parseGuestCollection,
  removeGuestItem,
  type GuestItem,
} from "@/lib/guest-collection";

const item = (over: Partial<GuestItem> = {}): GuestItem => ({
  id: "g1",
  cardId: "card-1",
  productId: null,
  name: "Eevee",
  setName: "Delta Reign",
  imageUrl: "https://example.test/eevee.png",
  slug: "eevee-dlr-114",
  condition: "NEAR_MINT",
  language: "EN",
  gradingCompany: "",
  grade: "",
  quantity: 1,
  valueOre: 23413,
  addedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("samla utan konto: lagringen", () => {
  it("läser tillbaka det som sparats och kastar trasiga rader tyst", () => {
    const raw = JSON.stringify([item(), { id: "x" }, null, "skräp", item({ id: "g2", cardId: "card-2", name: "Raikou ex", valueOre: 0, quantity: 0 })]);
    const out = parseGuestCollection(raw);
    expect(out.map((i) => i.id)).toEqual(["g1", "g2"]);
    // 0 kr är inget pris, och ett antal under 1 blir 1
    expect(out[1].valueOre).toBeNull();
    expect(out[1].quantity).toBe(1);
  });

  it("tål tomt, trasigt och fel sorts innehåll", () => {
    expect(parseGuestCollection(null)).toEqual([]);
    expect(parseGuestCollection("{inte json")).toEqual([]);
    expect(parseGuestCollection(JSON.stringify({ a: 1 }))).toEqual([]);
  });

  it("håller taket på antal rader", () => {
    const many = Array.from({ length: GUEST_COLLECTION_MAX + 20 }, (_, n) => item({ id: `g${n}`, cardId: `c${n}` }));
    expect(parseGuestCollection(JSON.stringify(many))).toHaveLength(GUEST_COLLECTION_MAX);
  });
});

describe("samla utan konto: lägga till och ta bort", () => {
  it("lägger nya kort överst och staplar samma vara på raden som finns", () => {
    const first = addGuestItems([], [item()]);
    const second = addGuestItems(first, [item({ id: "g2", cardId: "card-2", name: "Raikou ex" }), item({ id: "g3", quantity: 2, valueOre: 25000 })]);
    expect(second.map((i) => i.name)).toEqual(["Raikou ex", "Eevee"]);
    expect(second[1].quantity).toBe(3);
    expect(second[1].valueOre).toBe(25000);
  });

  it("ett annat skick eller en gradering är en egen rad", () => {
    const out = addGuestItems([item()], [item({ id: "g2", condition: "EXCELLENT" }), item({ id: "g3", gradingCompany: "PSA", grade: "10" })]);
    expect(out).toHaveLength(3);
  });

  it("ett okänt värde skriver aldrig över ett känt", () => {
    const out = addGuestItems([item()], [item({ id: "g2", valueOre: null })]);
    expect(out[0].valueOre).toBe(23413);
    expect(out[0].quantity).toBe(2);
  });

  it("tar bort en rad och räknar summan på det som har ett värde", () => {
    const list = [item({ quantity: 2 }), item({ id: "g2", cardId: "card-2", valueOre: null, quantity: 3 })];
    expect(guestCollectionTotals(list)).toEqual({ valueOre: 46826, cards: 5 });
    expect(removeGuestItem(list, "g1").map((i) => i.id)).toEqual(["g2"]);
  });
});

describe("samla utan konto: flytten in i kontot", () => {
  it("skickar kort, antal, skick, språk och värde — gradering bara när båda finns", () => {
    expect(guestImportBody(item({ quantity: 2 }))).toEqual({ cardId: "card-1", quantity: 2, condition: "NEAR_MINT", language: "EN", estimatedValue: 23413 });
    expect(guestImportBody(item({ productId: "p1", gradingCompany: "PSA", grade: "10", valueOre: null }))).toEqual({
      cardId: "card-1",
      productId: "p1",
      quantity: 1,
      condition: "NEAR_MINT",
      language: "EN",
      gradingCompany: "PSA",
      grade: "10",
    });
    expect(guestImportBody(item({ gradingCompany: "PSA", grade: "" }))).not.toHaveProperty("gradingCompany");
  });
});
