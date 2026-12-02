"use client";

import { useEffect, useState } from "react";
import { deviceHeaders } from "@/lib/device-id";
import { QuotaTile, type QuotaTileData } from "./more-ui";

/**
 * Gästens skanningsruta. Kvoten (10 per telefon, lib/guest-device.ts) bor på ENHETS-id:t,
 * som bara appen skickar — därför läses den här i klienten med samma anrop som skannern.
 * Webben (inget enhets-id, ingen gästskanning) och fel ⇒ "Logga in · Kräver konto".
 */
export function GuestScanTile({
  labels,
}: {
  labels: { name: string; left: string; login: string; needsAccount: string; guestOf: string };
}) {
  const [quota, setQuota] = useState<{ remaining: number; limit: number } | null | "none">(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const headers = await deviceHeaders();
      if (!Object.keys(headers).length) {
        if (alive) setQuota("none");
        return;
      }
      try {
        const res = await fetch("/api/scanner/quota", { headers, cache: "no-store" });
        const data: { remaining?: number; limit?: number; guest?: boolean } = res.ok ? await res.json() : {};
        if (!alive) return;
        setQuota(typeof data.remaining === "number" && typeof data.limit === "number" ? { remaining: data.remaining, limit: data.limit } : "none");
      } catch {
        if (alive) setQuota("none");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const q: QuotaTileData =
    quota === "none"
      ? { icon: "camera", name: labels.name, big: labels.login, small: true, sub: labels.needsAccount, href: "/logga-in?callbackUrl=%2Fskanna" }
      : quota === null
        ? { icon: "camera", name: labels.name, big: "–", sub: " ", href: "/skanna" }
        : {
            icon: "camera",
            name: labels.name,
            big: String(quota.remaining),
            unit: labels.left,
            left: quota.remaining,
            total: quota.limit,
            sub: labels.guestOf.replace("{limit}", String(quota.limit)),
            href: "/skanna",
          };
  return <QuotaTile q={q} />;
}
