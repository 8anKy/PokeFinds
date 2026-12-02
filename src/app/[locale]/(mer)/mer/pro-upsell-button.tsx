"use client";

import { useRouter } from "@/i18n/navigation";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { WHITE_BUTTON } from "./more-ui";

/** Gratiskontots vita knapp under kvoterna — öppnar paywall-arket (sidan /priser utan värd). */
export function ProUpsellButton({ label, source }: { label: string; source: string }) {
  const router = useRouter();
  return (
    <button type="button" onClick={() => openPaywallOrNavigate(router, { source })} className={`mt-2.5 ${WHITE_BUTTON}`}>
      {label}
    </button>
  );
}

/** "Uppgradera till Pro"-raden i listan: samma ark som knappen. */
export function ProUpsellRow({ children, source }: { children: React.ReactNode; source: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => openPaywallOrNavigate(router, { source })}
      className="block w-full text-left transition-colors active:bg-white/[0.04]"
    >
      {children}
    </button>
  );
}
