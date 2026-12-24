import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { Role } from "@prisma/client";
import { getLocale, getTranslations } from "next-intl/server";
import { auth, hasRole } from "@/lib/auth";
import { readSessionLite } from "@/lib/session-lite";
import { previewAllowedFor } from "@/lib/feature-preview";
import { prisma } from "@/lib/db";
import { communityV2Request } from "@/lib/community-v2-server";
import { newsFeedPublic } from "@/lib/news-feed-gate";
import { giveawayConfig, giveawayPhase } from "@/lib/giveaway";
import { HIDDEN_FEATURES } from "@/lib/hidden-features";
import { ACHIEVEMENTS } from "@/lib/achievements";
import { listUserAchievements } from "@/services/achievements";
import { getScannerQuota } from "@/services/scanner";
import { getGradingQuota, premiumMonthlyLimit } from "@/services/grading";
import { unreadConversationCount } from "@/services/chat";
import { getInviteStatus } from "@/services/invites";
import { LogoutButton } from "./logout-button";
import { GuestMore } from "./guest-more";
import { ProUpsellButton, ProUpsellRow } from "./pro-upsell-button";
import {
  FollowPills,
  MerAvatar,
  MerHead,
  MerLabel,
  MerRow,
  PlanChip,
  QuotaTile,
  type MerRowData,
  type QuotaTileData,
} from "./more-ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("More");
  return { title: t("metaTitle") };
}

/** Kvoterna nollställs vid UTC-månadens start (startOfMonthUtc) — "1 jan.". */
function resetLabel(locale: string): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(next);
}

type T = Awaited<ReturnType<typeof getTranslations<"More">>>;

/**
 * VEMS uppgifter får läsas ur databasen? Skalet ritas ur cookien, men den dekrypteras bara:
 * en kopierad cookie hade annars visat kontots uppgifter här långt efter att lösenordet
 * återställts. ⛔ Ta alltid användarens id härifrån före en läsning, aldrig ur cookien.
 * `cache` = en prövning per rendering, inte en per ruta.
 */
const freshUser = cache(async () => {
  const session = await auth();
  if (!session?.user) redirect("/logga-in?callbackUrl=%2Fmer");
  return session.user;
});

/**
 * KVOTERNA (skanningar + AI-gradering). Egen async-komponent bakom <Suspense>: sidan
 * ritas direkt ur sessionscookien och bara talen väntar på Neon (vid appstart sover
 * databasen). `freshUser()` HÄR, inte cookien: kvoten ska räknas på den färska planen.
 *
 * ⛔ PRO SER "∞", INTE ETT TAL — Pro-taket är ett skydd (skäligt bruk i villkoren), ingen
 * produktgräns. Skriver sidan "2 996 kvar" har vi publicerat en gräns kunden aldrig fått se.
 */
async function QuotaTiles() {
  const [user, t, locale] = await Promise.all([freshUser(), getTranslations("More"), getLocale()]);
  const { id: userId, role, isPro } = user;
  const planTier = isPro ? "PREMIUM" : "FREE";
  const [scan, grade] = await Promise.all([
    getScannerQuota(userId, planTier, role),
    getGradingQuota(userId, planTier),
  ]);
  const reset = resetLabel(locale);
  const unlimited = isPro || hasRole(role, "MODERATOR");
  const tiles: QuotaTileData[] = [
    unlimited
      ? {
          icon: "camera",
          name: t("quotaScans"),
          big: "∞",
          sub: isPro ? t("quotaUnlimitedPro") : t("quotaUnlimited"),
          href: "/skanna",
        }
      : {
          icon: "camera",
          name: t("quotaScans"),
          big: String(scan.remaining),
          unit: t("quotaLeft"),
          left: scan.remaining,
          total: scan.limit,
          sub: t("quotaOf", { limit: scan.limit, date: reset }),
          href: "/skanna",
        },
    grade.limit == null || grade.remaining == null
      ? { icon: "slab", name: t("quotaGrading"), big: "∞", sub: t("quotaUnlimited"), href: "/gradera" }
      : {
          icon: "slab",
          name: t("quotaGrading"),
          big: String(grade.remaining),
          unit: t("quotaLeft"),
          left: grade.remaining,
          total: grade.limit,
          sub: t("quotaOf", { limit: grade.limit, date: reset }),
          href: "/gradera",
        },
  ];
  return <QuotaRow tiles={tiles} />;
}

function QuotaRow({ tiles }: { tiles: QuotaTileData[] }) {
  return (
    <div className="mt-2 flex gap-2.5">
      {tiles.map((q) => (
        <QuotaTile key={q.href} q={q} />
      ))}
    </div>
  );
}

function quotaFallback(t: T): QuotaTileData[] {
  return [
    { icon: "camera", name: t("quotaScans"), big: "–", sub: " ", href: "/skanna" },
    { icon: "slab", name: t("quotaGrading"), big: "–", sub: " ", href: "/gradera" },
  ];
}

/** "Medlem sedan mars 2026 · Konto" — väntar på DB:n, raden står "Konto" så länge. */
async function MemberSince() {
  const { id: userId } = await freshUser();
  const [t, locale, account] = await Promise.all([
    getTranslations("More"),
    getLocale(),
    prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } }),
  ]);
  const since = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    account?.createdAt ?? new Date()
  );
  return <>{t("headSub", { since })}</>;
}

async function HeadAvatar({ name }: { name: string }) {
  const { id: userId } = await freshUser();
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { avatarUrl: true } });
  return <MerAvatar name={name} url={u?.avatarUrl} />;
}

interface Counts {
  watches?: number;
  unread?: number;
  badges?: number;
  invite?: { progress: number; required: number; earned: boolean };
}

/** Talen i listan, en rundtur för alla. */
async function loadCounts(userId: string, withMessages: boolean): Promise<Counts> {
  const [watches, badges, unread, invite] = await Promise.all([
    prisma.watchlistItem.count({ where: { userId } }),
    listUserAchievements(userId),
    withMessages ? unreadConversationCount(userId) : Promise.resolve(0),
    getInviteStatus(userId),
  ]);
  return {
    watches,
    badges: badges.length,
    unread,
    invite: { progress: invite.progress, required: invite.required, earned: invite.earned },
  };
}

async function MerListLoaded(props: Omit<MerListProps, "counts">) {
  const { id: userId } = await freshUser();
  const counts = await loadCounts(userId, props.communityV2);
  return <MerList {...props} counts={counts} />;
}

interface MerListProps {
  t: T;
  isPro: boolean;
  isAdmin: boolean;
  communityV2: boolean;
  tour: boolean;
  counts: Counts;
}

/**
 * EN platt lista (M-E): Bevakningar, Meddelanden, Utmärkelser, Nyheter, Bjud in, guiden,
 * Inställningar, Pro, Om Scoutr, Kontakt. Utan tal (medan de laddas) står samma rader.
 */
function MerList({ t, isPro, isAdmin, communityV2, tour, counts }: MerListProps) {
  // ⛔ RÄKNA NIVÅER, INTE MÄRKEN: "Samlare" är tre nivåer, nämnaren är 18 och inte 15.
  const totalBadges = ACHIEVEMENTS.reduce((n, d) => n + d.tiers.length, 0);
  const invite = counts.invite;
  const rows: MerRowData[] = [
    {
      href: "/bevakningar",
      icon: "bell",
      label: t("watches"),
      value: counts.watches != null ? String(counts.watches) : undefined,
      tour: "watches-row",
    },
    ...(communityV2
      ? [
          {
            href: "/meddelanden",
            icon: "mail" as const,
            label: t("messagesRow"),
            value: counts.unread ? t("messagesNew", { count: counts.unread }) : undefined,
            dot: !!counts.unread,
          },
        ]
      : []),
    {
      href: "/mer/utmarkelser",
      icon: "medal",
      label: t("badgesRow"),
      value: counts.badges != null ? `${counts.badges}/${totalBadges}` : undefined,
    },
    // Samma spak som sidhuvudets knapp (lib/news-feed-gate.ts): dold tills flödet släpps.
    ...(newsFeedPublic()
      ? [{ href: "/nyheter", icon: "news" as const, label: t("newsRow"), unseen: "news" as const }]
      : []),
    // Giveawayn — raden finns bara medan den PÅGÅR.
    ...(!HIDDEN_FEATURES.giveaway && giveawayPhase(giveawayConfig(), new Date()) === "open"
      ? [{ href: "/giveaway", icon: "gift" as const, label: t("giveawayRow") }]
      : []),
    // Engångserbjudande: uttagen belöning ⇒ raden försvinner (ägarbeslut).
    ...(!invite?.earned
      ? [
          {
            href: "/mer/bjud-in",
            icon: "gift" as const,
            label: t("inviteRowTitle", { count: invite?.required ?? 3 }),
            sub: t("inviteRowSub"),
            value: invite ? t("inviteRowValue", { count: invite.progress, required: invite.required }) : undefined,
          },
        ]
      : []),
    ...(tour ? [{ href: "/produkter?guide=1", icon: "compass" as const, label: t("tourAgain") }] : []),
    { href: "/installningar", icon: "sliders", label: t("settings") },
    ...(isAdmin ? [{ href: "/admin", icon: "panel" as const, label: t("admin") }] : []),
  ];
  const proRow: MerRowData = isPro
    ? { href: "/mer/prenumeration", icon: "crown", label: t("subscription"), sub: t("manageBody") }
    : {
        href: "/priser",
        icon: "crown",
        label: t("upgrade"),
        sub: t("upgradeSub", { grades: premiumMonthlyLimit() }),
        value: t("proPrice"),
      };
  const tail: MerRowData[] = [
    { href: "/mer/om", icon: "info", label: t("aboutRow") },
    { href: "/mer/kontakt", icon: "chat", label: t("contactRow") },
  ];
  return (
    <div className="mt-4 flex flex-col">
      {rows.map((r) => (
        <MerRow key={r.href} row={r} />
      ))}
      {isPro ? (
        <MerRow row={proRow} />
      ) : (
        <ProUpsellRow source="mer-row">
          <MerRow row={proRow} asDiv />
        </ProUpsellRow>
      )}
      {tail.map((r) => (
        <MerRow key={r.href} row={r} />
      ))}
    </div>
  );
}

export default async function MerPage() {
  // Cookien, inte auth() — se lib/session-lite.ts och QuotaTiles ovan.
  const session = await readSessionLite();
  const t = await getTranslations("More");
  // Gäst: ingen inloggningsvägg — samma sida med gästens innehåll.
  if (!session) return <GuestMore />;
  const role = session.role as Role;
  const isAdmin = hasRole(role, "MODERATOR");
  // Pro-märket ritas ur cookien (≤ 30 min gammalt) — en etikett, ingen behörighet.
  const isPro = session.isPro;
  const [communityV2, locale] = await Promise.all([communityV2Request(role), getLocale()]);
  const name = session.name ?? t("defaultName");
  const month = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date());
  const tour = previewAllowedFor("APP_TOUR", { role: session.role, email: session.email });
  const listProps = { t, isPro, isAdmin, communityV2, tour };

  return (
    // ⛔ INGET `data-native-bounce` här längre (ägaren 2026-12-02: "black bars on the top and
    // bottom and isnt like the other tabs"): gummibandsprovet låste skalet mellan statusfältet
    // och menyraden, så innehållet kunde inte glida in under dem som på de andra flikarna.
    // Mer scrollar i dokumentet som Utforska och Samlingen.
    <div className="mx-auto max-w-md pb-2">
      <MerHead
        href="/installningar"
        avatar={
          <Suspense fallback={<MerAvatar name={name} />}>
            <HeadAvatar name={name} />
          </Suspense>
        }
        name={name}
        chip={<PlanChip label={isPro ? t("planChipPro") : t("planChipFree")} pro={isPro} />}
        sub={
          <Suspense fallback={t("headSubFallback")}>
            <MemberSince />
          </Suspense>
        }
      />

      <MerLabel className="mt-6">{t("quotaTitle", { month })}</MerLabel>
      <Suspense fallback={<QuotaRow tiles={quotaFallback(t)} />}>
        <QuotaTiles />
      </Suspense>
      {!isPro && (
        <ProUpsellButton source="mer-quota" label={t("upsellButton", { price: t("proPrice") })} />
      )}

      <Suspense fallback={<MerList {...listProps} counts={{}} />}>
        <MerListLoaded {...listProps} />
      </Suspense>

      <FollowPills title={t("followTitle")} />
      <LogoutButton />
    </div>
  );
}
