"use client";

import type { ReactNode } from "react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import messages from "../../../messages/en.json?client";

/** Egen fil per språk ⇒ egen, evigt cachad skriptfil per språk. Se intl-provider.tsx. */
export default function Messages({ timeZone, children }: { timeZone: string; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" timeZone={timeZone} messages={messages as AbstractIntlMessages}>
      {children}
    </NextIntlClientProvider>
  );
}
