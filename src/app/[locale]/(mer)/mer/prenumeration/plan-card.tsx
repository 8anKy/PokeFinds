"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Capacitor } from "@capacitor/core";
import { refreshSessionToken } from "@/lib/client-session";
import {
  loadCurrentStorePlan,
  purchasesAvailable,
  restorePremium,
  storeManagementUrl,
  type CurrentStorePlan,
} from "@/lib/purchases";
import type { ProSource } from "@/lib/plan";
import { useToast } from "@/components/ui/toast";
import { GLASS } from "../more-ui";

/**
 * Planens kort + knapparna. Butiksköpets detaljer (månad/år, förnyas när) finns bara i
 * telefonens butik (RevenueCat) och läses här; webbens och gåvans datum kommer från servern.
 *
 * ⛔ "store" kan aldrig sägas upp av oss — knappen öppnar butikens egen sida.
 * ⛔ Stripe-portalen aldrig inne i appen (ingen webbkassa i App Store-/Play-skalet).
 */
export function PlanCard({
  userId,
  source,
  stripeUntil,
  bonusUntil,
  children,
}: {
  userId: string;
  source: ProSource;
  stripeUntil: string | null;
  bonusUntil: string | null;
  children: ReactNode;
}) {
  const t = useTranslations("MerPages");
  const tHome = useTranslations("ProHome");
  const tPay = useTranslations("Paywall");
  const locale = useLocale();
  const { toast } = useToast();
  const [store, setStore] = useState<CurrentStorePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const native = Capacitor.isNativePlatform();

  useEffect(() => {
    if (source !== "store" || !purchasesAvailable()) return;
    let alive = true;
    loadCurrentStorePlan(userId)
      .then((c) => alive && setStore(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [source, userId]);

  const storeName =
    store?.store === "play_store" || (!store && Capacitor.getPlatform() === "android") ? "Google Play" : "App Store";
  const storeDate = store?.expiresAt
    ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(new Date(store.expiresAt))
    : null;

  const line =
    source === "store"
      ? [
          store?.kind === "year" ? tPay("planYear") : store?.kind === "month" ? tPay("planMonth") : null,
          storeDate ? (store?.willRenew ? t("planRenews", { date: storeDate }) : t("planUntil", { date: storeDate })) : null,
        ]
          .filter(Boolean)
          .join(" · ") || tHome("viaStore", { store: storeName })
      : source === "stripe"
        ? [tHome("viaWeb"), stripeUntil ? t("planPaidUntil", { date: stripeUntil }) : null].filter(Boolean).join(" · ")
        : source === "bonus"
          ? [tHome("viaBonus"), bonusUntil ? t("planUntil", { date: bonusUntil }) : null].filter(Boolean).join(" · ")
          : tHome("viaRole");

  async function manage() {
    if (source === "stripe") {
      setBusy(true);
      const res = await fetch("/api/billing/portal", { method: "POST" }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (data?.url) window.location.href = data.url as string;
      else {
        toast({ title: tHome("manageFailed"), variant: "error" });
        setBusy(false);
      }
      return;
    }
    const url = await storeManagementUrl(userId).catch(() => null);
    if (url) window.location.href = url;
    else toast({ title: tHome("manageHint") });
  }

  async function restore() {
    setBusy(true);
    try {
      const ok = await restorePremium(userId);
      if (ok) await refreshSessionToken();
      toast({ title: ok ? t("restored") : t("restoreNone"), variant: ok ? "success" : undefined });
    } catch {
      toast({ title: t("restoreFailed"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  const canManage = (source === "stripe" && !native) || (source === "store" && purchasesAvailable());
  const manageLabel = source === "stripe" ? t("manageWeb") : t("manageStore", { store: storeName });
  const hint =
    source === "store" && storeDate && store?.willRenew
      ? t("cancelNote", { store: storeName, date: storeDate })
      : source === "bonus"
        ? tHome("manageBonus")
        : source === "role"
          ? tHome("manageRole")
          : source === "stripe" && native
            ? tHome("manageWeb")
            : source === "store" && !purchasesAvailable()
              ? tHome("manageHint")
              : null;

  return (
    <div>
      <div className="rounded-3xl border border-holo-cyan/35 bg-gradient-to-br from-holo-cyan/[0.16] via-[rgba(30,30,34,0.72)] to-[rgba(30,30,34,0.72)] p-[18px]">
        <div className="flex items-center gap-2">
          <span className="text-[22px] font-bold tracking-[-0.02em] text-ink">Scoutr Pro</span>
          <span className="rounded-md bg-[#fafafa] px-1.5 py-0.5 text-[10px] font-extrabold leading-none tracking-[0.04em] text-[#0a0a0b]">
            {t("planActive")}
          </span>
        </div>
        <div className="mt-1.5 text-sm text-[#d4d4d8]">{line}</div>
      </div>

      {children}

      {canManage && (
        <button
          type="button"
          onClick={() => void manage()}
          disabled={busy}
          className={`mt-[22px] flex h-[50px] w-full items-center justify-center rounded-full text-[15px] font-semibold text-ink disabled:opacity-60 ${GLASS}`}
        >
          {manageLabel}
        </button>
      )}
      {native && purchasesAvailable() && (
        <button
          type="button"
          onClick={() => void restore()}
          disabled={busy}
          className={`${canManage ? "mt-1" : "mt-[22px]"} flex h-12 w-full items-center justify-center text-sm font-medium text-[#d4d4d8] disabled:opacity-60`}
        >
          {t("restore")}
        </button>
      )}
      {hint && <p className="mt-1.5 text-[13px] leading-[1.45] text-ink-muted">{hint}</p>}
    </div>
  );
}
