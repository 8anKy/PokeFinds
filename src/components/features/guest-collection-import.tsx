"use client";

/**
 * GÄSTENS KORT FLYTTAR IN I KONTOT (se lib/guest-collection.ts).
 *
 * Ligger i rot-layouten och gör ingenting förrän BÅDA är sanna: besökaren är inloggad och det
 * finns kort sparade på enheten. Då läggs de in i kontots samling, ett i taget, och varje kort
 * som gått in tas bort ur den lokala listan — ett avbrott (stängd app, tappat nät) lämnar resten
 * kvar till nästa gång, och inget kort läggs in två gånger.
 *
 * ⛔ Bar `fetch`, inte `apiFetch`: den skickar till inloggningen vid 401, och den här komponenten
 * finns på inloggningssidan också. Med en återkallad session och sparade kort laddade sidan om
 * sig själv utan slut. Ett 401 avslutar rundan; korten flyttas efter nästa inloggning.
 */
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useAuthHint } from "@/lib/auth-hint";
import { settleSignedOut } from "@/lib/client-api";
import { useToast } from "@/components/ui/toast";
import { guestImportBody, loadGuestCollection, removeGuestItem, saveGuestCollection } from "@/lib/guest-collection";

/** Två flikar/omritningar får aldrig flytta samma lista samtidigt. */
let running = false;

export function GuestCollectionImport() {
  const loggedIn = useAuthHint();
  const t = useTranslations("CollectionV2");
  const router = useRouter();
  const { toast } = useToast();
  const done = useRef(false);

  useEffect(() => {
    if (loggedIn !== true) {
      done.current = false; // nästa inloggning i samma flik får en egen runda
      return;
    }
    if (done.current || running) return;
    const items = loadGuestCollection();
    if (items.length === 0) return;
    done.current = true;
    running = true;
    void (async () => {
      let moved = 0;
      let left = items;
      for (const item of items) {
        try {
          const res = await fetch("/api/collection", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(guestImportBody(item)),
          });
          if (res.status === 401) {
            await settleSignedOut();
            break;
          }
          if (!res.ok) continue; // kortet ligger kvar och prövas igen vid nästa besök
          moved += item.quantity;
          left = removeGuestItem(left, item.id);
          saveGuestCollection(left);
        } catch {
          // Utan nät: samma sak, kortet ligger kvar på enheten.
        }
      }
      running = false;
      if (moved > 0) {
        toast({ title: t("guestImported", { count: moved }), variant: "success" });
        router.refresh();
      }
    })();
  }, [loggedIn, router, t, toast]);

  return null;
}
