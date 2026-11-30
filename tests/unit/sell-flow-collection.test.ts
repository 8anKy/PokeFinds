import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SÄLJFLÖDET FRÅN SAMLINGEN + TANGENTBORDET (2026-11-30). Två saker ägaren fick påpeka och som
 * inte får glida tillbaka: flödet saknades i Samlingen, och arkets textfält låg bakom tangentbordet.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("säljflödet från samlingen", () => {
  const grid = read("src/app/[locale]/(portfolio)/samling/mobile-collection-grid.tsx");
  const page = read("src/app/[locale]/(portfolio)/samling/page.tsx");
  const flow = read("src/components/features/scanner-v2-sell.tsx");
  const sheet = read("src/components/features/scanner-v2-chrome.tsx");

  it("samlingen öppnar samma flöde som skannern, bakom samma spak", () => {
    expect(page).toContain('previewAllowedFor("SELL_FLOW", session.user)');
    expect(grid).toContain('source="collection"');
    expect(grid).toContain('import("@/components/features/scanner-v2-sell")');
    // Väljläget: flera kort på en gång.
    expect(grid).toContain('ts("sfSellPicked", { count: selectedGroups.length })');
  });

  it("förseglade produkter och redan utlagda kort går aldrig in i nya flödet", () => {
    const start = grid.slice(grid.indexOf("const startSell"), grid.indexOf("[toast, ts]"));
    expect(start).toContain("items.filter((it) => it.isSingle)");
    expect(start).toContain("it.copies.some((c) => !c.listed)");
  });

  it("flera exemplar av samma kort skickas som EN annons utan group-flaggan", () => {
    expect(flow).toContain("sameCard ? { copies: sameCard }");
    // Ett utlagt exemplar kan aldrig bockas i.
    expect(flow).toContain("disabled={c.listed}");
    expect(flow).toContain("d.copies.includes(c.key) && !c.listed");
  });

  it("arken med textfält glider upp över tangentbordet", () => {
    expect(sheet).toContain("useKeyboardHeight(!!props.keyboardLift && props.open)");
    const sub = flow.slice(flow.indexOf("ARKET FÖR ETT VAL"));
    expect(sub.slice(0, sub.indexOf("kicker="))).toContain("keyboardLift");
  });

  it("de nya texterna finns på båda språken", () => {
    for (const file of ["messages/sv.json", "messages/en.json"]) {
      const scanner = JSON.parse(read(file)).Scanner as Record<string, string>;
      for (const key of ["sfCopiesOf", "sfCopiesTitle", "sfCopiesOne", "sfCopiesMany", "sfCopyBought", "sfDoneNoteCollection", "sfSellPicked", "sfSealedLeftOut", "sfAllListed"]) {
        expect(scanner[key], `${file}: ${key}`).toBeTruthy();
      }
    }
  });
});
