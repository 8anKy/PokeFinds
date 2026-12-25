import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ⛔ Trådflödet får ALDRIG prerenderas vid bygget: `next build` kör utan S3-env,
 * så `imageUrl()` ger null och den prerenderade HTML:en saknar bildtaggarna helt.
 * Cache-handlerns seed-lager serverar den filen efter varje deploy — symptomet var
 * att flödets bilder försvann "ibland" medan den öppnade tråden alltid visade dem.
 * En tom `generateStaticParams` räckte i Next 14. Next 16 prerenderar sidorna ändå, så det som skyddar är
 * NO_SEED i server/cache-handler.cjs: byggets kopia läses aldrig, och första renderingen sker i runtime.
 */
const PAGES: Array<[string, number]> = [
  ["src/app/[locale]/(marketing)/forum/page.tsx", 300],
  ["src/app/[locale]/(marketing)/forum/g/[slug]/page.tsx", 300],
  // Nyhetsflödet läser en fil på volymen — samma fälla (2026-09-11: tomt flöde bakat i bygget).
  ["src/app/[locale]/(marketing)/nyheter/page.tsx", 3600],
  ["src/app/[locale]/(marketing)/evenemang/page.tsx", 3600],
];

describe("ISR-sidor som beror på runtime-miljön prerenderas inte vid bygget", () => {
  for (const [page, ttl] of PAGES) {
    it(`${page} har en tom generateStaticParams`, () => {
      const src = readFileSync(page, "utf8");
      expect(src).toMatch(new RegExp(`export const revalidate = ${ttl};`));
      expect(src).toMatch(/generateStaticParams\(\)\s*{\s*return \[\];\s*}/);
    });

    it(`${page}: byggets kopia läses aldrig`, async () => {
      const route = "/sv" + page.replace("src/app/[locale]/(marketing)", "").replace("/page.tsx", "").replace("[slug]", "allmant");
      const dir = mkdtempSync(join(tmpdir(), "seed-"));
      const server = join(dir, "server");
      const file = join(server, "app", route);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(join(dir, "BUILD_ID"), "b1");
      for (const [ext, body] of [["html", "<html>byggets</html>"], ["rsc", "r"], ["meta", "{}"]]) writeFileSync(`${file}.${ext}`, body);
      const other = join(server, "app", "/sv/om");
      for (const [ext, body] of [["html", "<html>om</html>"], ["rsc", "r"], ["meta", "{}"]]) writeFileSync(`${other}.${ext}`, body);
      const Handler = createRequire(import.meta.url)("../../server/cache-handler.cjs");
      const cache = new Handler({ serverDistDir: server, maxMemoryCacheSize: 0 });
      expect(await cache.get(`/route-cache/APP_PAGE/abc/$${route}`, { kind: "APP_PAGE" })).toBeNull();
      expect((await cache.get("/route-cache/APP_PAGE/abc/$/sv/om", { kind: "APP_PAGE" }))?.value.html).toContain("om");
      rmSync(dir, { recursive: true, force: true });
    });
  }
});
