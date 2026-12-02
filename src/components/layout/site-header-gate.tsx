"use client";

import type { ReactNode } from "react";
import { usePathname } from "@/i18n/navigation";
import { hidesMobileSiteHeader } from "@/lib/subpage-routes";

/**
 * Döljer logotyphuvudet på MOBIL för undersidorna — där tar `SubpageHeader`
 * (bakåtcirkel + titel) över raden. Desktop visar alltid huvudet.
 *
 * Bara en klass, ingen `auth()`/`cookies()`: huvudet ligger i rot-nära layouter
 * som måste förbli statiskt renderbara (ISR-regeln i CLAUDE.md). `usePathname`
 * finns på servern också, så klassen är densamma vid SSR och hydrering.
 */
export function SiteHeaderGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // ⛔ En sticky header inuti en lika hög wrapper kan inte följa dokumentet.
  // Det är wrappern som måste fästas, annars scrollar huvudet bort på profilen.
  // Community har en egen mobilrad. Två huvuden tryckte kartan och butikerna
  // nedanför skärmen innan användaren ens hade valt en butik. Utforska leder med
  // sökfältet (ägarbeslut 2026-11-27). Listan bor i lib/subpage-routes.ts.
  const ownsMobileHeader = hidesMobileSiteHeader(pathname);
  return <div className={`lg:sticky lg:top-0 lg:z-40 ${ownsMobileHeader ? "hidden lg:block" : ""}`}>{children}</div>;
}
