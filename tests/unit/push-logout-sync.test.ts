/**
 * Varje utloggning ska ta bort telefonen från kontot FÖRE signOut (anropet kräver sessionen), och varje
 * inloggning ska registrera den igen. Glöms det andra ledet får en betalande användare inga larm förrän
 * appen startas om — och inget i gränssnittet säger det.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = (f: string) => readFileSync(path.resolve(__dirname, "../../src", f), "utf8");

describe("notiser vid ut- och inloggning", () => {
  it.each(["app/[locale]/(mer)/mer/logout-button.tsx", "components/layout/account-menu.tsx", "components/layout/app-shell.tsx"])(
    "%s avregistrerar telefonen före signOut",
    (f) => {
      const code = src(f);
      const off = code.indexOf("unregisterPush()");
      expect(off).toBeGreaterThan(0);
      expect(code.indexOf("signOut({")).toBeGreaterThan(off);
    }
  );

  it.each([
    ["app/[locale]/(auth)/logga-in/page.tsx", "setAuthHint(true)"],
    ["app/[locale]/(auth)/registrera/page.tsx", "setAuthHint(true)"],
    ["components/features/social-login-buttons.tsx", 'outcome.kind === "signed-in"'],
  ])("%s registrerar telefonen igen", (f, after) => {
    const code = src(f);
    // refreshPush läser inloggad-hinten, så den måste vara satt först.
    expect(code.indexOf("refreshPush()")).toBeGreaterThan(code.indexOf(after));
    expect(code.indexOf(after)).toBeGreaterThan(0);
  });
});

it("/produkter: IP-taket på sök prövas innan katalogen läses, och bara när någon söker", () => {
  const code = src("app/[locale]/(marketing)/produkter/page.tsx");
  const limit = code.indexOf("const searchLimited = !!params.query && (await overIpLimit(");
  expect(limit).toBeGreaterThan(0);
  expect(code.indexOf(": getExploreFeed(params, 0, PAGE_SIZE)")).toBeGreaterThan(limit);
});
