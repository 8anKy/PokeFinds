import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * LEVERANSKEDJAN I ACTIONS. En tagg (`@v4`) kan flyttas till annan kod av den som tar över ett
 * action, och koden kör då bredvid databas- och API-nycklarna. En commit-SHA går inte att flytta.
 * Tre handskrivna jobb hade ändå hamnat på taggar, och fem saknade `permissions:`, eftersom
 * regeln bara stod i de andra filernas kommentarer. Därför den här vakten.
 */
const DIR = resolve(__dirname, "../../.github/workflows");
const FILES = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
const read = (file: string) => readFileSync(resolve(DIR, file), "utf8").replace(/\r\n/g, "\n");

/**
 * Ingen SHA för upload-artifact finns i repot, och en gissad SHA fäller jobbet. ⛔ Fyll inte på
 * listan: slå upp SHA:n, pinna och ta bort raden. Tills dess får inget jobb som använder ett
 * opinnat action ha hemligheter på jobbnivå (egen kontroll nedan).
 */
const UNPINNED = new Set(["actions/upload-artifact@v4"]);

const usesOf = (yml: string) => [...yml.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((m) => m[1]);

describe("GitHub-workflowsens leveranskedja", () => {
  it("hittar filerna och deras actions", () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(FILES.flatMap((f) => usesOf(read(f))).length).toBeGreaterThan(50);
  });

  it.each(FILES)("%s pinnar varje action på en commit-SHA", (file) => {
    const loose = usesOf(read(file)).filter((u) => !/@[0-9a-f]{40}$/.test(u) && !UNPINNED.has(u));
    expect(loose).toEqual([]);
  });

  it.each(FILES)("%s sätter GITHUB_TOKEN:s rättigheter själv", (file) => {
    expect(read(file)).toMatch(/^permissions:/m);
  });

  it.each(FILES)("%s kör bara paket ur package-lock", (file) => {
    expect(read(file)).not.toMatch(/^[^#\n]*\bnpx\s+(?:--yes|-y)\b/m);
  });

  it.each(FILES.filter((f) => usesOf(read(f)).some((u) => UNPINNED.has(u))))(
    "%s har inga hemligheter på jobbnivå bredvid ett opinnat action",
    (file) => {
      const jobEnv = read(file).match(/^ {4}env:\n(?: {6}.*\n)*/m)?.[0] ?? "";
      expect(jobEnv).not.toMatch(/secrets\./);
    }
  );
});
