import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SVEPETS FLYT (2026-11-30, ägaren: "a little laggy and low fps" från Utforska in i en produkt
 * och tillbaka). Fyra saker gjorde skillnaden och får inte glida tillbaka — de syns inte i
 * datorns webbläsare, bara på telefonen, så de vaktas här i källan.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("svepet: sidan under", () => {
  const overlay = read("src/components/features/product-overlay.tsx");
  const snapshot = read("src/components/layout/route-swipe-snapshot.tsx");
  const motion = read("src/lib/page-motion.ts");
  const css = read("src/styles/globals.css");

  it("produktvyn lägger aldrig ut kopian vid touchstart — den ligger färdigritad", () => {
    const start = overlay.slice(overlay.indexOf("const onStart"), overlay.indexOf("const onMove"));
    expect(start).not.toContain("showUnderlay");
    expect(start).not.toContain("roundLeadingEdge");
    expect(start).not.toContain("offsetWidth");
    // Kopian visas en gång, när produkten öppnas.
    expect(overlay.match(/showUnderlay\(/g)?.length).toBe(1);
  });

  it("inglidningen är tre CSS-animationer som startar samtidigt, inte en övergång från JavaScript", () => {
    for (const part of ["panel", "under", "dim"]) expect(css).toContain(`[data-page-enter="${part}"]`);
    expect(overlay).not.toContain("requestAnimationFrame(() => {\n        secondFrame");
    expect(overlay).not.toContain("setPanelEntering");
  });

  it("svepet räknas från riktningslåset, så vyn inte hoppar ikapp fingret", () => {
    for (const file of [overlay, read("src/components/ui/swipe-back.tsx"), read("src/app/[locale]/(scan)/skanna/page.tsx")]) {
      expect(file).toContain("startX = t.clientX;");
    }
  });

  it("den rundade framkanten har samma radie på alla hörn (ingen mask per bildruta i iOS)", () => {
    expect(motion).toContain('el.style.borderRadius = "20px";');
    for (const file of [motion, overlay, read("src/components/ui/swipe-back.tsx")]) {
      expect(file).not.toContain("borderTopLeftRadius");
    }
  });

  it("kopian tar bara med det som syns, och bara rutnäts-/flexbarn byts mot tomma ytor", () => {
    expect(snapshot).toContain('display.includes("flex") || display.includes("grid")');
    expect(snapshot).toContain("outside && prunable");
    // Hållaren placeras med top, aldrig transform (fixed-ytor i kopian mäts annars mot hållaren).
    const mount = snapshot.slice(snapshot.indexOf("export function mountShellCopy"));
    expect(mount.slice(0, mount.indexOf("\n}\n"))).not.toContain("transform");
  });

  it("kopian är en stillbild: ingen rörelse, ingen oskärpa, inga egna lager", () => {
    const rule = css.slice(css.indexOf("[data-swipe-back-underlay] *,"));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toContain("backdrop-filter: none !important");
    expect(body).toContain("will-change: auto !important");
    expect(body).toContain("transition: none !important");
    expect(body).toContain("animation-duration: 0s !important");
  });
});
