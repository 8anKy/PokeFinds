import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engineImageUrl, failureReasons } from "@/lib/scanner-image-url";

describe("bildadressen till skannermotorn", () => {
  it("gör våra egna proxyvägar till fulla adresser", () => {
    expect(engineImageUrl("/api/ct-image/283468?f=bug-catcher.jpg", "https://scoutr.se")).toBe(
      "https://scoutr.se/api/ct-image/283468?f=bug-catcher.jpg"
    );
    expect(engineImageUrl("/api/x", "https://scoutr.se/")).toBe("https://scoutr.se/api/x");
  });

  it("rör inte fulla adresser", () => {
    const url = "https://images.tcggo.com/a/b.png?v=1";
    expect(engineImageUrl(url, "https://scoutr.se")).toBe(url);
  });

  it("räknar ihop motorns fel per orsak, utan den kortspecifika adressen", () => {
    expect(
      failureReasons([
        { error: "unknown url type: '/api/ct-image/1?f=a.jpg'" },
        { error: "unknown url type: '/api/ct-image/2?f=b.jpg'" },
        { error: "HTTP Error 404: Not Found" },
        {},
      ])
    ).toEqual({ "unknown url type": 2, "HTTP Error 404: Not Found": 1, okänt: 1 });
  });

  it("engine-sync skickar aldrig katalogens råa adress", () => {
    const route = readFileSync("src/app/api/cron/engine-sync/route.ts", "utf8");
    expect(route).toMatch(/imageUrl: engineImageUrl\(c\.imageUrl!\)/);
  });
});
