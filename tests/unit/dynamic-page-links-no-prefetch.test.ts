import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Profilen och samtalet läser databasen i `generateMetadata`. Next 16 kör den även när en länk bara
 * FÖRHÄMTAS (14 gjorde det inte), så varje synlig <Link> dit kostade en Neon-fråga: 12 per visning av
 * forumet, också för en utloggad. Förhämtningen gav inget: sidorna är dynamiska och har ingen loading.tsx.
 */
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });
const TARGET = /<Link\b[^>]*?href=\{(?:[a-zA-Z]+\()?(?:`\/(?:profil|meddelanden)\/|conversationPath\()/;

describe("länkar till sidor som läser databasen i sin titel", () => {
  it("förhämtas aldrig", () => {
    const missing: string[] = [];
    let found = 0;
    for (const f of files(join(process.cwd(), "src"))) {
      for (const tag of readFileSync(f, "utf8").split(/(?=<Link\b)/).slice(1)) {
        const head = tag.slice(0, 700);
        if (!TARGET.test(head)) continue;
        found++;
        const hrefAt = head.search(/href=\{/);
        if (!head.slice(hrefAt, hrefAt + 160).includes("prefetch={false}")) missing.push(f);
      }
    }
    expect(found).toBeGreaterThanOrEqual(9);
    expect(missing).toEqual([]);
  });
});
