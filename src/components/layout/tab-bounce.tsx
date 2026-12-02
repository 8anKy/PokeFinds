"use client";

import { useEffect, useLayoutEffect } from "react";
import { usePathname } from "@/i18n/navigation";

/**
 * TILLFÄLLIG STUDS PÅ FLIKARNA I GAMLA iPhone-APPAR (2026-12-02, ägaren: "make it without
 * the build so when i release the new build then we can drop the temporary bounce").
 *
 * Installerade iPhone-appar (≤ 1.6) stänger av studsen på dokumentets scrollvy natively,
 * och det går inte att slå på från webben. Inre scrollytor studsar däremot (Bevakningar).
 * Därför rullar flikarnas skal i en EGEN yta över hela skärmen — under statusfältet och
 * under menyraden, så inga svarta band (felet i Mer-provet 11-25) — men bara när
 * rotskriptet stämplat `data-ios-bounce-fix` (layout.tsx: FoilioApp/≤1.6 på iPhone).
 * Reglerna står i globals.css ("TILLFÄLLIG STUDS").
 *
 * ⛔ TA BORT när 1.7 är ute och tvingande: den här filen, CSS-blocket, stämpeln i
 * rotskriptet, skalets scrollTop i scroll-reset.tsx och offseten i route-swipe-snapshot.tsx.
 * Nya bygget (1.7) slår på dokumentets studs natively och får aldrig stämpeln.
 */
export const TAB_BOUNCE_ROUTES = new Set(["/produkter", "/samling", "/forum", "/community", "/mer"]);

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function TabBounce() {
  const pathname = usePathname();
  useIsoLayoutEffect(() => {
    const root = document.documentElement;
    if (!root.hasAttribute("data-ios-bounce-fix")) return;
    const p = (pathname ?? "").replace(/\/+$/, "") || "/";
    if (TAB_BOUNCE_ROUTES.has(p)) root.setAttribute("data-tab-root", "");
    else root.removeAttribute("data-tab-root");
  }, [pathname]);
  return null;
}
