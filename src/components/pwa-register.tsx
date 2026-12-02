"use client";

import { useEffect } from "react";

/**
 * Service workern är BORTTAGEN (2026-06-29). Den cachade resurser och orsakade
 * upprepade reload-loopar ("flimmer") i Capacitor-WebView:en efter deployer, utan
 * att ge något värde för den native appen (alltid online). I stället AVREGISTRERAR
 * vi alla kvarvarande SW:ar och rensar cachar så stuck:ade enheter självläker.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => void r.unregister()))
      .catch(() => {});
    if (typeof caches !== "undefined") {
      caches
        .keys()
        .then((keys) => keys.forEach((k) => void caches.delete(k)))
        .catch(() => {});
    }
  }, []);

  // ⛔ STUDSVAKTEN ÄR BORTTAGEN (2026-12-02): appen studsar med telefonens egen
  // gummibandsstuds på varje sida (globals.css, native/ios/AppDelegate.swift).

  useEffect(() => {
    // STUDSEN DÖR NÄR APPEN KOMMER TILLBAKA FRÅN BAKGRUNDEN — I INSTALLERADE iPhone-APPAR.
    // Deras skal (`killBounce`, före 2026-12-02) stänger av studsen på ALLA scrollvyer
    // varje gång appen blir aktiv, och en sekund senare en gång till — även WebKits
    // inre scrollvyer för sidor som rullar i egen yta (undersidorna, produktvyn).
    // WebKit sätter den inte igen förrän ytan byggs om. Nya skalet rör bara dokumentet;
    // tills det är ute görs ytorna kort oscrollbara EFTER skalets andra varv så att
    // WebKit kastar scrollvyn och bygger en ny, med studs. Ett svep inom ~1 s efter
    // återkomsten hinner före — det lagas bara av appbygget.
    const SEL = "[data-swipe-back-scroll], [data-bounce-scroller]";
    let timers: number[] = [];
    const rebuild = () => {
      document.querySelectorAll<HTMLElement>(SEL).forEach((el) => {
        const top = el.scrollTop;
        el.style.overflowY = "hidden";
        // En bildruta + marginal: lagerträdet måste skickas med ytan oscrollbar.
        requestAnimationFrame(() =>
          window.setTimeout(() => {
            el.style.removeProperty("overflow-y");
            el.scrollTop = top;
          }, 60)
        );
      });
    };
    const onActive = () => {
      if (document.visibilityState !== "visible") return;
      timers.forEach((id) => window.clearTimeout(id));
      // Skalet kör direkt OCH +1 s; bygg om strax efter vart och ett av varven.
      timers = [250, 1150, 1700].map((ms) => window.setTimeout(rebuild, ms));
    };
    document.addEventListener("visibilitychange", onActive);
    window.addEventListener("focus", onActive);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      document.removeEventListener("visibilitychange", onActive);
      window.removeEventListener("focus", onActive);
    };
  }, []);

  return null;
}
