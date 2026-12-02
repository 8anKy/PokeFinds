"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { IconChevronRight, IconSearch } from "@/components/ui/icons";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { RestockPausedBanner } from "@/components/features/restock-paused-banner";
import { dateLocaleTag } from "@/lib/format";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { cn } from "@/lib/utils";
import type { SettingsUser } from "./settings-user";

/**
 * Inställningarnas REGISTER i nya utseendet (canvasen, godkänt 2026-12-02): en sökruta
 * som glaspiller, sedan platta rader (rubrik + vad som är PÅ, pil) med hårlinje under,
 * språket som egen rad och planen under rubriken "Plan".
 *
 * ⛔ SAMMANFATTNINGARNA RÄKNAS UR SAMMA DATA SOM UNDERSIDAN VISAR. En handskriven
 * text hade blivit fel den dag en spak byter default eller döljs.
 *
 * ⛔ SÖKET ÄR HELA POÄNGEN med uppdelningen: träffarna är de ENSKILDA inställningarna,
 * inte sidorna — man söker på "veckobrev", inte på "notiser".
 */
export function SettingsIndex({ user }: { user: SettingsUser }) {
  const t = useTranslations("Settings");
  const [query, setQuery] = useState("");

  /** Slår ihop det som är påslaget till en rad; inget påslaget → ett ord. */
  const join = (parts: string[]) => (parts.length ? parts.join(", ") : t("summaryNone"));

  const notif = user.notificationSettings;
  const notifSummary = join(
    [
      notif.push && t("notifPush"),
      notif.email && t("notifEmail"),
      user.isPro && notif.allRestocks && t("notifAll"),
      notif.push && notif.portfolioPush && t("notifPortfolioPush"),
      notif.news && t("notifNews"),
    ].filter((s): s is string => typeof s === "string")
  );

  const visibilitySummary = join(
    [
      user.isPublicCollection && t("publicCollection"),
      user.communityV2 && user.allowPurchaseRequests && t("allowPurchaseRequests"),
    ].filter((s): s is string => typeof s === "string")
  );

  const connectionsSummary = join(
    [
      user.discordEnabled && user.discordUsername && t("discordTitle"),
      user.traderaUserId && t("traderaTitle"),
    ].filter((s): s is string => typeof s === "string")
  );

  const pages = [
    {
      href: "/installningar/profil",
      label: t("profileTitle"),
      summary: `${user.name} · ${user.email}`,
      // Träffar när man söker på det som FAKTISKT bor på sidan.
      terms: [t("nameLabel"), t("emailLabel"), t("languageTitle")],
    },
    {
      href: "/installningar/notiser",
      label: t("notifTitle"),
      summary: notifSummary,
      terms: [t("notifEmail"), t("notifWeekly"), t("notifNews"), t("notifAll"), t("notifPush")],
    },
    {
      href: "/installningar/synlighet",
      label: t("visibilityTitle"),
      summary: visibilitySummary,
      terms: [t("publicCollection"), t("allowPurchaseRequests")],
    },
    {
      href: "/installningar/kopplingar",
      label: t("connectionsTitle"),
      summary: connectionsSummary,
      terms: [t("discordTitle"), t("traderaTitle"), t("traderaShowOnProfile")],
    },
    {
      href: "/installningar/konto",
      label: t("gdprTitle"),
      summary: t("accountSummary"),
      terms: [t("exportData"), t("deleteAccount")],
    },
  ];

  const q = query.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!q) return [];
    return pages.flatMap((p) =>
      p.terms
        .filter((term) => term.toLowerCase().includes(q))
        .map((term) => ({ href: p.href, term, page: p.label }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div>
      <RestockPausedBanner />

      <label className="flex h-[50px] items-center gap-2.5 rounded-full border border-white/[0.12] bg-[rgba(30,30,34,0.72)] px-4">
        <IconSearch size={20} className="shrink-0 text-ink-muted" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
          className="h-11 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-faint"
        />
      </label>

      {q ? (
        hits.length > 0 ? (
          <div className="mt-2 flex flex-col">
            {hits.map((hit) => (
              <IndexRow key={`${hit.href}-${hit.term}`} href={hit.href} label={hit.term} sub={hit.page} />
            ))}
          </div>
        ) : (
          <p className="mt-4 text-[13px] text-ink-faint">{t("searchEmpty", { query: query.trim() })}</p>
        )
      ) : (
        <>
          <div className="mt-2 flex flex-col">
            {pages.map((p) => (
              <IndexRow key={p.href} href={p.href} label={p.label} sub={p.summary} />
            ))}
            {/* Språket byts på plats — det förtjänar ingen egen sida. */}
            <div className="flex min-h-[68px] items-center gap-3 border-b border-surface-border">
              <span className="flex-1 text-base font-semibold text-ink">{t("languageTitle")}</span>
              <LocaleSwitcher />
            </div>
          </div>

          <div className="mt-[26px] text-[13px] text-ink-muted">{t("planTitle")}</div>
          <PlanIndexRow user={user} />
        </>
      )}
    </div>
  );
}

const ROW = "flex min-h-[68px] w-full items-center gap-3 border-b border-surface-border text-left";

function RowBody({ label, sub, value }: { label: string; sub?: ReactNode; value?: string }) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-base font-semibold text-ink">{label}</span>
        {sub && <span className="truncate text-[13px] text-ink-muted">{sub}</span>}
      </span>
      {value && <span className="shrink-0 text-sm text-[#d4d4d8]">{value}</span>}
      <IconChevronRight size={18} className="shrink-0 text-ink-muted" />
    </>
  );
}

function IndexRow({ href, label, sub }: { href: string; label: string; sub?: string }) {
  return (
    <Link href={href} className={cn(ROW, "transition-colors active:bg-white/[0.04]")}>
      <RowBody label={label} sub={sub} />
    </Link>
  );
}

/**
 * Planraden. Pro: "Pro · Hantera din prenumeration". Gratis: "Uppgradera till Pro" ⇒
 * paywall-arket. Gratisperioden (inbjudningsbonusen) visas med SLUTDATUM — utan det
 * upptäcker man att den tagit slut genom att larmen tystnar.
 */
function PlanIndexRow({ user }: { user: SettingsUser }) {
  const t = useTranslations("Settings");
  const locale = useLocale();
  const router = useRouter();
  if (user.isPro && !user.bonusProUntil) {
    return (
      <Link href="/priser" className={cn(ROW, "transition-colors active:bg-white/[0.04]")}>
        <RowBody label={t("proBadge")} sub={t("planManage")} />
      </Link>
    );
  }
  const sub = user.bonusProUntil
    ? t("freeUntil", {
        date: new Date(user.bonusProUntil).toLocaleDateString(dateLocaleTag(locale), {
          year: "numeric",
          month: "long",
          day: "numeric",
        }),
      })
    : t("planUpgradeSub");
  return (
    <button
      type="button"
      onClick={() => openPaywallOrNavigate(router, { source: "settings" })}
      className={cn(ROW, "transition-colors active:bg-white/[0.04]")}
    >
      <RowBody
        label={user.bonusProUntil ? t("continueProCta") : t("upgradeCta")}
        sub={sub}
        value={t("planPrice")}
      />
    </button>
  );
}
