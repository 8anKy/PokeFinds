"use client";

import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { MerRow } from "./more-ui";

/** "Version 1.6" — bara i appen (webben har ingen version att visa). */
export function AppVersionRow({ label }: { label: string }) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let alive = true;
    import("@capacitor/app")
      .then(({ App }) => App.getInfo())
      .then((info) => alive && setVersion(info.version))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!version) return null;
  return (
    <MerRow
      row={{
        href: "#",
        icon: "info",
        noIcon: true,
        label,
        trailing: <span className="shrink-0 text-sm tabular-nums text-ink-muted">{version}</span>,
      }}
    />
  );
}
