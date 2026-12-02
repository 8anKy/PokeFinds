"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * Lagerstatus som en liten prick + ett ord (nya utseendet 2026-12-01, skissen "Utforska"):
 * fylld turkos prick = går att köpa (Finns, Förhandsboka, Begränsat), tom grå ring = allt
 * annat (Slut, Okänt, Uppskattat). Orden är desamma som förut (`Stock`-namnrymden).
 * ⛔ En accent: ingen gul/röd status här — färgen säger bara "går att köpa".
 * DELAS av Utforskas kort, kortvyns pris och butikslistan (ägaren 2026-12-02: samma lagerord överallt).
 */
const BUYABLE_STATUS = new Set(["IN_STOCK", "PREORDER", "LIMITED"]);
const KNOWN_STATUS = new Set(["IN_STOCK", "OUT_OF_STOCK", "PREORDER", "LIMITED", "UNKNOWN", "ESTIMATE"]);

export function StockDot({ stockStatus }: { stockStatus: string }) {
  const t = useTranslations("Stock");
  const status = KNOWN_STATUS.has(stockStatus) ? stockStatus : "UNKNOWN";
  const buyable = BUYABLE_STATUS.has(status);
  return (
    <span
      data-stock={status}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-none",
        buyable ? "text-ink/85" : "text-ink-muted"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]",
          buyable ? "border-holo-cyan bg-holo-cyan" : "border-ink-faint bg-transparent"
        )}
      />
      <span className="truncate">{t(status)}</span>
    </span>
  );
}
