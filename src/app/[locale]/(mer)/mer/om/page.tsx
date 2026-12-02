import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { MerRow, type MerRowData } from "../more-ui";
import { AppVersionRow } from "../app-version-row";

/**
 * Mer → Om Scoutr (canvasen runda 51, godkänt 2026-12-02): en rubrik, en mening om vad
 * Scoutr är, sedan dokumenten som rader. Den långa sidan /om (SEO, FAQ, "Så rankar vi"
 * som villkor §8 hänvisar till) ligger kvar orörd — raden "Så rankar vi" leder dit.
 *
 * ⛔ "Över 40 svenska butiker" står också i /om:s FAQ, llms.txt och Organization-noden —
 * ändra dem tillsammans.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MerPages");
  return { title: t("aboutTitle"), robots: { index: false } };
}

export default async function MerAboutPage() {
  const t = await getTranslations("MerPages");
  const rows: MerRowData[] = [
    { href: "/om#ranking", icon: "info", noIcon: true, label: t("aboutRanking") },
    { href: "/om", icon: "info", noIcon: true, label: t("aboutMore") },
    { href: "/villkor", icon: "info", noIcon: true, label: t("aboutTerms") },
    { href: "/integritetspolicy", icon: "info", noIcon: true, label: t("aboutPrivacy") },
    { href: "/cookies", icon: "info", noIcon: true, label: t("aboutCookies") },
  ];
  return (
    <SwipeBack fallback="/mer" coverViewport restLayer={false}>
      <div className="mx-auto max-w-md px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6">
        <SubpageHeader title={t("aboutTitle")} fallback="/mer" />
        <h1 className="font-display text-[26px] font-bold leading-[1.15] tracking-[-0.03em] text-ink">
          {t("aboutHeadline")}
        </h1>
        <p className="mt-2.5 text-[15px] leading-[1.5] text-[#d4d4d8]">{t("aboutBody")}</p>
        <div className="mt-[18px] flex flex-col">
          {rows.map((r) => (
            <MerRow key={r.href} row={r} />
          ))}
          <AppVersionRow label={t("aboutVersion")} />
        </div>
      </div>
    </SwipeBack>
  );
}
