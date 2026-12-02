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

  // ⛔ STUDSVAKTEN OCH OMBYGGNADEN AV MER-FLIKENS SCROLLYTA ÄR BORTTAGNA (2026-12-02):
  // appen studsar nu med telefonens egen gummibandsstuds på varje sida (globals.css,
  // native/ios/AppDelegate.swift). Vakten blockerade just den rörelsen i toppen.

  return null;
}
