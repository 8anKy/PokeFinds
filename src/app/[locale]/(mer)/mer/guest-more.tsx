import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { previewAllowedFor } from "@/lib/feature-preview";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { giveawayConfig, giveawayPhase } from "@/lib/giveaway";
import { HIDDEN_FEATURES } from "@/lib/hidden-features";
import { newsFeedPublic } from "@/lib/news-feed-gate";
import { GuestScanTile } from "./guest-scan-tile";
import {
  FollowPills,
  GLASS,
  MerGuestAvatar,
  MerHead,
  MerLabel,
  MerRow,
  PlanChip,
  QuotaTile,
  WHITE_BUTTON,
  type MerRowData,
} from "./more-ui";

/**
 * "Mer" för en GÄST — M-E som den inloggade (2026-12-02): samma rubrik, samma två rutor,
 * samma lista. Skillnaden är VAD som står där: gästens skanningar (10 per telefon, läses
 * på telefonen — servern vet inte vilken enhet sidan ritas för), AI-graderingen kräver
 * konto, och Skapa konto / Logga in under rutorna.
 */
export async function GuestMore() {
  const t = await getTranslations("More");
  const rows: MerRowData[] = [
    { href: "#", icon: "globe", label: t("guestLanguage"), trailing: <LocaleSwitcher /> },
    ...(newsFeedPublic() ? [{ href: "/nyheter", icon: "news" as const, label: t("newsRow") }] : []),
    ...(!HIDDEN_FEATURES.giveaway && giveawayPhase(giveawayConfig(), new Date()) === "open"
      ? [{ href: "/giveaway", icon: "gift" as const, label: t("giveawayRow") }]
      : []),
    // Startar om appens guidade tur (lib/app-tour.ts) — bara när turen är släppt för alla.
    ...(previewAllowedFor("APP_TOUR", null)
      ? [{ href: "/produkter?guide=1", icon: "compass" as const, label: t("tourAgain") }]
      : []),
    { href: "/mer/om", icon: "info", label: t("aboutRow") },
    { href: "/priser", icon: "crown", label: t("pricingRow") },
    { href: "/mer/kontakt", icon: "chat", label: t("contactRow") },
  ];

  return (
    <div className="mx-auto max-w-md pb-2">
      <MerHead
        avatar={<MerGuestAvatar />}
        name={t("guestName")}
        chip={<PlanChip label={t("guestChip")} pro={false} />}
        sub={t("guestHeadSub")}
      />

      <MerLabel className="mt-6">{t("quotaTitleGuest")}</MerLabel>
      <div className="mt-2 flex gap-2.5">
        <GuestScanTile
          labels={{
            name: t("quotaScans"),
            left: t("quotaLeft"),
            login: t("quotaLogin"),
            needsAccount: t("quotaNeedsAccount"),
            guestOf: t.raw("quotaGuestOf") as string,
          }}
        />
        <QuotaTile
          q={{
            icon: "slab",
            name: t("quotaGrading"),
            big: t("quotaLogin"),
            small: true,
            sub: t("quotaNeedsAccount"),
            href: "/logga-in?callbackUrl=%2Fgradera",
          }}
        />
      </div>
      <div className="mt-2.5 flex gap-2.5">
        <Link href="/registrera" className={`${WHITE_BUTTON} flex-[1.3]`}>
          {t("guestRegister")}
        </Link>
        <Link
          href="/logga-in?callbackUrl=%2Fmer"
          className={`flex h-[50px] flex-1 items-center justify-center rounded-full text-[15px] font-semibold text-ink ${GLASS}`}
        >
          {t("guestLogin")}
        </Link>
      </div>

      <div className="mt-4 flex flex-col">
        {rows.map((r) => (
          <MerRow key={r.href + r.label} row={r} />
        ))}
      </div>

      <FollowPills title={t("followTitle")} />

      <p className="mt-[18px] text-[13px] leading-[1.6] text-ink-faint">
        <Link href="/villkor" prefetch={false} className="hover:text-ink">
          {t("legalTerms")}
        </Link>
        {" · "}
        <Link href="/integritetspolicy" prefetch={false} className="hover:text-ink">
          {t("legalPrivacy")}
        </Link>
        {" · "}
        <Link href="/cookies" prefetch={false} className="hover:text-ink">
          {t("legalCookies")}
        </Link>
      </p>
    </div>
  );
}
