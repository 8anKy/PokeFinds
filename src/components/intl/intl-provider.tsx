"use client";

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import type { routing } from "@/i18n/routing";

/**
 * TEXTERNA LIGGER I EN SKRIPTFIL, INTE I SIDAN (2026-12-25).
 *
 * Förut skickade rot-layouten hela språkfilen som prop: ~190 kB (~55 kB packat) i VARJE sida, och en gång
 * till i den första förhämtade länken. Två tredjedelar av varje sidas vikt var samma texter om och om igen,
 * i utgående trafik, i sidcachen på volymen och i telefonen. Nu hämtas de en gång, från edgen, och ligger
 * kvar i webbläsaren tills texterna ändras.
 *
 * ⛔ Skicka aldrig `messages` från en serverkomponent igen (tests/unit/client-messages.test.ts).
 * ⛔ Ingen `loading` på dynamic(): då hamnar hela appen i en egen Suspense-gräns, och en uppdatering innan
 * den hydrerat hade ritat om sidan från noll. Utan den väntar hydreringen, precis som på övriga skript.
 */
const PROVIDERS = {
  sv: dynamic(() => import("./messages-sv")),
  en: dynamic(() => import("./messages-en")),
};

export function IntlProvider({
  locale,
  timeZone,
  children,
}: {
  locale: (typeof routing.locales)[number];
  /** Serverns tidszon, så att datum ritas lika på servern och i webbläsaren. */
  timeZone: string;
  children: ReactNode;
}) {
  const Messages = PROVIDERS[locale];
  return <Messages timeZone={timeZone}>{children}</Messages>;
}
