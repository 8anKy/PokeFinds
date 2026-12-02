import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { proSource } from "@/lib/plan";
import { premiumMonthlyLimit } from "@/services/grading";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { GLASS, MerLabel } from "../more-ui";
import { PlanCard } from "./plan-card";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MerPages");
  return { title: t("planTitle") };
}

/**
 * Mer → Prenumeration (canvasen runda 51, godkänt 2026-12-02): planen överst, "Det här har
 * Pro gett dig" som fyra rutor, vad som ingår, Hantera + Återställ köp.
 *
 * ⛔ VISA VÄRDET, INTE KOSTNADEN (memory: prenumerations-UI utan betalningsräknare): inga
 * "du har betalat X kr", inga månadsräknare. ⛔ Rutornas tal är RIKTIGA räkningar ur
 * databasen och etiketterna säger exakt vad som räknats — "restock-larm till dig", inte
 * "före gratiskonton", för vi vet inte vilka av dem som kom medan kontot var Pro.
 * Bara för Pro — gratiskontot går till paywall-arket från Mer.
 */
export default async function MerPlanPage() {
  const session = await auth();
  if (!session?.user) redirect("/logga-in?callbackUrl=%2Fmer%2Fprenumeration");
  if (!session.user.isPro) redirect("/priser");
  const userId = session.user.id;
  const [t, locale, user, scanRows, scanMissed, grades, restocks, priceAlerts] = await Promise.all([
    getTranslations("MerPages"),
    getLocale(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true, planTier: true, role: true, bonusProUntil: true, stripeProUntil: true },
    }),
    prisma.scannerJob.count({ where: { userId, status: { not: "FAILED" } } }),
    prisma.scannerJob.count({
      where: { userId, status: { not: "FAILED" }, result: { path: ["matched"], equals: false } },
    }),
    prisma.gradingJob.count({ where: { userId, status: "COMPLETED" } }),
    prisma.alert.count({ where: { userId, type: "RESTOCK", status: { in: ["SENT", "READ"] } } }),
    prisma.alert.count({
      where: { userId, type: { in: ["PRICE_DROP", "PRICE_TARGET"] }, status: { in: ["SENT", "READ"] } },
    }),
  ]);
  if (!user) redirect("/logga-in");
  const source = proSource(user);
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
  const since = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(user.createdAt);

  const stats = [
    { v: Math.max(0, scanRows - scanMissed), k: t("statScans", { since }) },
    { v: grades, k: t("statGrades") },
    { v: restocks, k: t("statRestocks") },
    { v: priceAlerts, k: t("statPrice") },
  ];
  const included = [t("inclScan"), t("inclGrades", { count: premiumMonthlyLimit() }), t("inclRestock"), t("inclPrices")];

  return (
    <SwipeBack fallback="/mer" coverViewport restLayer={false}>
      <div className="mx-auto max-w-md px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6">
        <SubpageHeader title={t("planTitle")} fallback="/mer" />
        <PlanCard
          userId={userId}
          source={source}
          stripeUntil={user.stripeProUntil ? fmt(user.stripeProUntil) : null}
          bonusUntil={user.bonusProUntil ? fmt(user.bonusProUntil) : null}
        >
          <MerLabel className="mt-[22px]">{t("statsTitle")}</MerLabel>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            {stats.map((s) => (
              <div key={s.k} className={`flex flex-col gap-1 rounded-[20px] p-3.5 ${GLASS}`}>
                <span className="text-[26px] font-bold tracking-[-0.03em] tabular-nums text-ink">
                  {new Intl.NumberFormat(locale).format(s.v)}
                </span>
                <span className="text-[13px] leading-[1.35] text-ink-muted">{s.k}</span>
              </div>
            ))}
          </div>
          <MerLabel className="mb-1 mt-[22px]">{t("inclTitle")}</MerLabel>
          {included.map((x) => (
            <div key={x} className="flex min-h-12 items-center gap-3 border-b border-surface-border text-[15px] text-ink">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0 text-holo-cyan" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5 10 17 19 7" />
              </svg>
              {x}
            </div>
          ))}
        </PlanCard>
      </div>
    </SwipeBack>
  );
}
