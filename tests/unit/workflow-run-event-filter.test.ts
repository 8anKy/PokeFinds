import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * VÄCKARKLOCKAN, LANENS GRIND, VAKTEN OCH RESERVENS SPÄRR räknar körningar av en workflow-fil.
 * En pull request från en fork kan ändra samma fil till `on: pull_request`, och GitHub listar den
 * körningen under samma fil. Räknas den ser natten ut att ha gått: inga priser den dagen, eller
 * en lane som avstår, och inget blir rött. Grannen cron-chain-sync.test.ts vaktar workflow_run-leden.
 */
const DIR = resolve(__dirname, "../../.github/workflows");
const FILTER = 'select((.event // "") | startswith("pull_request") | not)';

/** Varje ställe som listar körningar: texten från anropet till nästa sådant ställe, högst 700 tecken. */
const listings = readdirSync(DIR).flatMap((name) => {
  const yml = readFileSync(resolve(DIR, name), "utf8").replace(/\r\n/g, "\n");
  // Kommentarer bort (de får nämna API:t), och \" → " (två av filtren står inom dubbla citattecken).
  const code = yml.replace(/^\s*#.*$/gm, "").replace(/\\"/g, '"');
  const starts = [...code.matchAll(/gh run list\b|\/runs\?/g)].map((m) => m.index);
  return starts.map((start, i) => ({ name, call: code.slice(start, Math.min(start + 700, starts[i + 1] ?? Infinity)) }));
});

describe("en pull request räknas aldrig som en av våra egna körningar", () => {
  it("hittar alla fyra ställena", () => {
    expect(listings.map((l) => l.name).sort()).toEqual([
      "cardmarket-refresh.yml",
      "discord-restock.yml",
      "discord-restock.yml",
      "discord-restock.yml",
    ]);
  });

  it.each(listings)("$name filtrerar på event", ({ call }) => {
    expect(call).toContain(FILTER);
    // Utan fältet i svaret är .event null, och då släpper filtret igenom allt.
    if (call.startsWith("gh run list")) expect(call).toMatch(/--json [\w,]*\bevent\b/);
  });

  it("väckarklockan läser en hel sida, annars kan andras körningar tränga ut den äkta", () => {
    const kick = listings.filter((l) => l.name === "discord-restock.yml" && l.call.startsWith("gh run list"));
    expect(kick).toHaveLength(1);
    expect(kick[0].call).toContain("--limit 100 ");
  });
});
