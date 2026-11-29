/**
 * Säljflödets rena del: vilka kort som hör till vilken annons (ägarens design 2026-11-29).
 */
import { describe, expect, it } from "vitest";
import {
  listingId,
  listingValueKr,
  listingsFromGroups,
  moveCard,
  separateGroups,
  sortGroupsByValue,
  splitGroup,
} from "@/lib/sell-flow";

describe("listingId", () => {
  it("ett ensamt kort bär sin egen nyckel", () => {
    expect(listingId(["a"])).toBe("a");
  });
  it("en grupp får samma id oavsett i vilken ordning korten drogs dit", () => {
    expect(listingId(["b", "a", "c"])).toBe(listingId(["c", "b", "a"]));
    expect(listingId(["a", "b"])).not.toBe(listingId(["a", "c"]));
  });
});

describe("moveCard", () => {
  const start = separateGroups(["ray", "eevee", "sprig", "talon"]);

  it("börjar med varje kort i sin egen annons", () => {
    expect(start).toEqual([["ray"], ["eevee"], ["sprig"], ["talon"]]);
  });

  it("drar ett kort till en annan annons och tar bort den tomma", () => {
    expect(moveCard(start, "eevee", 2)).toEqual([["ray"], ["sprig", "eevee"], ["talon"]]);
  });

  it("ger ett kort i en grupp en egen annons direkt efter gruppen", () => {
    const grouped = [["ray"], ["sprig", "eevee", "talon"]];
    expect(moveCard(grouped, "eevee", "own")).toEqual([["ray"], ["sprig", "talon"], ["eevee"]]);
  });

  it("rör ingenting när kortet släpps på sin egen annons eller redan är ensamt", () => {
    expect(moveCard(start, "ray", 0)).toEqual(start);
    expect(moveCard(start, "ray", "own")).toEqual(start);
    expect(moveCard(start, "finns-inte", 1)).toEqual(start);
    expect(moveCard(start, "ray", 9)).toEqual(start);
  });

  it("ändrar aldrig listan den fick in", () => {
    const copy = JSON.parse(JSON.stringify(start));
    moveCard(start, "eevee", 0);
    expect(start).toEqual(copy);
  });
});

describe("splitGroup och listingsFromGroups", () => {
  it("delar upp en grupp på dess plats", () => {
    expect(splitGroup([["ray"], ["a", "b"], ["talon"]], 1)).toEqual([["ray"], ["a"], ["b"], ["talon"]]);
  });
  it("bygger annonser och hoppar över tomma", () => {
    expect(listingsFromGroups([["ray"], [], ["a", "b"]])).toEqual([
      { id: "ray", keys: ["ray"] },
      { id: "g:a+b", keys: ["a", "b"] },
    ]);
  });
});

describe("listingValueKr", () => {
  it("summerar korten i hela kronor", () => {
    expect(listingValueKr([23_413, 8_205, 2_810])).toBe(344);
  });
  it("föreslår aldrig 0 kr", () => {
    expect(listingValueKr([34])).toBe(1);
  });
  it("null när inget kort har ett värde", () => {
    expect(listingValueKr([null, null])).toBeNull();
    expect(listingValueKr([null, 500])).toBe(5);
  });
});

describe("sortGroupsByValue", () => {
  it("dyrast först, lika värde behåller ordningen", () => {
    const value = (k: string) => ({ ray: 247_876, eevee: 23_413, zorua: 34, growl: 34 } as Record<string, number>)[k] ?? null;
    expect(sortGroupsByValue([["zorua"], ["eevee"], ["growl"], ["ray"]], value)).toEqual([
      ["ray"], ["eevee"], ["zorua"], ["growl"],
    ]);
    expect(sortGroupsByValue([["zorua", "eevee"], ["ray"]], value)).toEqual([["ray"], ["zorua", "eevee"]]);
  });
});
