import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import SERVER_ONLY from "@/i18n/server-only-namespaces.json";
import en from "../../messages/en.json";
import sv from "../../messages/sv.json";
import loader from "@/i18n/client-messages-loader.cjs";

/**
 * Klienten får språkfilen UTAN de namnrymder bara servern läser (components/intl/intl-provider.tsx).
 * Hamnar en namnrymd fel visar gränssnittet nyckelnamnet i stället för texten — tyst, bara i webbläsaren.
 */
function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}
/** Utan kommentarsrader: de nämner anropen i löptext. */
const files = sources(path.resolve("src")).map((p) => ({
  p,
  text: fs.readFileSync(p, "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""),
}));

describe("klientens texter", () => {
  it("ingen namnrymd som är borttagen för klienten används med useTranslations", () => {
    const hits = files.flatMap(({ p, text }) =>
      [...text.matchAll(/useTranslations\(\s*["'`]([A-Za-z0-9_]+)/g)]
        .filter((m) => SERVER_ONLY.includes(m[1]))
        .map((m) => `${p}: ${m[1]}`)
    );
    expect(hits, "stryk namnrymden ur src/i18n/server-only-namespaces.json").toEqual([]);
  });

  it("useTranslations får alltid en utskriven namnrymd (annars ser inte testet ovan den)", () => {
    const hits = files.flatMap(({ p, text }) =>
      [...text.matchAll(/\buseTranslations\((?!\s*["'][A-Za-z0-9_.]+["']\s*\))[^)]*\)/g)].map((m) => `${p}: ${m[0]}`)
    );
    expect(hits).toEqual([]);
  });

  it("laddaren tar bort exakt listan, i båda språken", () => {
    for (const all of [sv, en] as Record<string, unknown>[]) {
      const client = JSON.parse(loader.call({ addDependency() {} }, JSON.stringify(all)));
      expect(Object.keys(all).filter((ns) => !(ns in client)).sort()).toEqual([...SERVER_ONLY].sort());
      expect(client.Nav).toEqual(all.Nav);
    }
  });

  it("ingen serverkomponent skickar texterna i sidan igen", () => {
    const hits = files.filter(({ p, text }) => /<NextIntlClientProvider/.test(text) && !p.includes(path.join("components", "intl")));
    expect(hits.map((h) => h.p)).toEqual([]);
  });
});
