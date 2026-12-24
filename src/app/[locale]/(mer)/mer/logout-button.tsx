"use client";

import { useTranslations } from "next-intl";
import { signOut } from "next-auth/react";
import { useRouter } from "@/i18n/navigation";
import { setAuthHint } from "@/lib/auth-hint";
import { unregisterPush } from "@/lib/push-client";

export function LogoutButton() {
  const t = useTranslations("More");
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        // redirect:false → ingen hård navigering (den skickar ut till Safari i
        // Capacitor-appen). EN enda navigering (replace, ingen refresh): refresh()
        // re-hämtade den nu utloggade /mer-sidan → server-redirect till /logga-in
        // SAMTIDIGT som push:en ville till /produkter = kapplöpning/flimmer i WebView:en.
        await unregisterPush(); // före signOut — kräver sessionen
        await signOut({ redirect: false });
        setAuthHint(false);
        router.replace("/produkter");
      }}
      // M-E (2026-12-02): en grå textknapp längst ned, ingen ram — den står ensam
      // under Följ Scoutr och ska inte läsa som en menyrad man råkar trycka på.
      className="mt-3.5 flex h-[52px] w-full items-center justify-center text-[15px] font-medium text-ink-muted transition-colors hover:text-ink active:text-ink"
    >
      {t("logout")}
    </button>
  );
}
