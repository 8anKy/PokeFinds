import fs from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "../../messages/en.json";
import sv from "../../messages/sv.json";

vi.mock("@/lib/fonts", () => ({ inter: { variable: "font" } }));
vi.mock("@/styles/globals.css", () => ({}));

import GlobalNotFound from "@/app/global-not-found";

/** 404 för adresser som inte matchar någon sida. Next visar sin egen engelska standardsida om något av detta brister. */
describe("global-not-found", () => {
  const html = renderToStaticMarkup(createElement(GlobalNotFound));
  const [svenska, engelska] = html.split('data-lang="en" class');

  it("är påslagen i next.config.mjs", () => {
    expect(fs.readFileSync("next.config.mjs", "utf8")).toMatch(/globalNotFound: true/);
  });

  it("bär båda språken, med länkar på samma språk som texten", () => {
    expect(svenska).toContain(sv.NotFound.title);
    expect(engelska).toContain(en.NotFound.title);
    for (const path of ["/produkter", "/samling", "/skanna", "/forum", "/mer"]) {
      expect(svenska).toContain(`href="${path}"`);
      expect(engelska).toContain(`href="/en${path}"`);
    }
    expect(engelska).not.toMatch(/href="\/(?!en\/)/);
  });

  it("skriptet väljer engelska bara under /en", () => {
    const script = html.match(/<script>(.*?)<\/script>/)![1];
    const langFor = (pathname: string) => {
      const document = { documentElement: { lang: "sv" } };
      new Function("location", "document", script)({ pathname }, document);
      return document.documentElement.lang;
    };
    expect(["/en", "/en/finns-inte", "/finns-inte", "/energi", "/a/en"].map(langFor)).toEqual(["en", "en", "sv", "sv", "sv"]);
  });
});
