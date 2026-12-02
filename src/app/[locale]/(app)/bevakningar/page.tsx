import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { listWatchlist } from "@/services/watchlist";
import { listSetWatches } from "@/services/set-watch";
import { listAlerts } from "@/services/alerts";
import { countMissedRestocks } from "@/services/missed-restocks";
import { ProTextLink } from "@/components/features/pro-cta";
import { alertCopyKey } from "@/lib/alert-copy";
import { priceAlertsPaused } from "@/lib/price-alerts-pause";
import { restockAlertsPaused } from "@/lib/restock-alerts-pause";
import { formatDateTime, formatRelative } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { LinkButton } from "@/components/ui/button";
import { IconBell, IconChevronDown, IconPlus } from "@/components/ui/icons";
import { lowestBuyableByProduct } from "@/services/alerts";
import { prisma } from "@/lib/db";
import { utcDaysAgo } from "@/lib/utils";
import { WatchlistTable, type WatchlistRow } from "./watchlist-table";
import { SubpageHeader } from "@/components/layout/subpage-header";
import { SwipeBack } from "@/components/ui/swipe-back";
import { CircleButton } from "@/components/ui/back-circle";
import { RestockPausedBanner } from "@/components/features/restock-paused-banner";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Watchlist");
  return { title: t("metaTitle") };
}

const ALERT_STATUS: Record<string, { labelKey: string; variant: BadgeVariant }> = {
  PENDING: { labelKey: "statusPending", variant: "warning" },
  SENT: { labelKey: "statusSent", variant: "info" },
  FAILED: { labelKey: "statusFailed", variant: "danger" },
  READ: { labelKey: "statusRead", variant: "default" },
};

export default async function WatchlistPage() {
  const session = await auth();
  if (!session?.user) redirect("/logga-in");
  const t = await getTranslations("Watchlist");
  const locale = await getLocale();
  // force-dynamic ovan → env läses per besök; ingen ISR-fördröjning här.
  const restockPaused = restockAlertsPaused();
  const pricePaused = priceAlertsPaused();

  const [items, alerts, setWatches] = await Promise.all([
    listWatchlist(session.user.id),
    listAlerts(session.user.id, { page: 1, pageSize: 15 }),
    listSetWatches(session.user.id),
  ]);
  // "Det du missade": gratiskontots påfyllningar senaste veckan — det ärligaste
  // Pro-argumentet (services/missed-restocks.ts). En fråga, bara för Free, bara
  // när larmen är igång (under pausen hade raden sålt något vi stängt av).
  const productIds = items.map((i) => i.product.id);
  // "Köp hos …" + prislarmets ledtext (2026-10-25): två frågor över hela listan,
  // aldrig en per kort. Köpbarheten är rubrikprisets (lowestBuyableByProduct).
  const [missed, buyable, lows] = await Promise.all([
    !session.user.isPro && !restockPaused && items.length > 0 ? countMissedRestocks(productIds) : Promise.resolve(0),
    lowestBuyableByProduct(productIds),
    productIds.length > 0
      ? prisma.priceSnapshot.groupBy({
          by: ["productId"],
          where: { productId: { in: productIds }, date: { gte: utcDaysAgo(30) }, minPrice: { gt: 0 } },
          _min: { minPrice: true },
        })
      : Promise.resolve([] as { productId: string; _min: { minPrice: number | null } }[]),
  ]);
  const low30 = new Map(lows.map((l) => [l.productId, l._min.minPrice ?? null]));

  const rows: WatchlistRow[] = items.map((item) => ({
    id: item.id,
    targetPrice: item.targetPrice,
    restockAlert: item.restockAlert,
    priceAlert: item.priceAlert,
    isPaused: item.isPaused,
    createdAt: item.createdAt.toISOString(),
    product: {
      id: item.product.id,
      title: item.product.title,
      slug: item.product.slug,
      // Bild + kategori kommer GRATIS med i listWatchlist-frågan (den include:ar
      // hela produkten) — de plockades bara aldrig ut hit. Ingen extra rundtur
      // per rad; lägg ALDRIG en egen bilduppslagning i den här mappningen.
      imageUrl: item.product.imageUrl,
      category: item.product.category,
      lowestPrice: item.product.lowestPrice,
      setName: item.product.set?.name ?? null,
      inStockCount: item.product.inStockCount,
    },
    buy: (() => {
      const b = buyable.get(item.product.id);
      return b ? { offerId: b.id, retailerName: b.retailer.name, price: b.price, url: b.url } : null;
    })(),
    low30: low30.get(item.product.id) ?? null,
  }));

  return (
    // Sidbytet (kant-svep + parallax). Helsidesytan är `fixed` och lämnar skalets luft
    // bakom sig, så sidan bär sin egen. `restLayer={false}`: se ui/swipe-back.tsx.
    <SwipeBack fallback="/mer" coverViewport restLayer={false}>
    <div className="space-y-6 px-2.5 pb-[calc(var(--bottom-tabs-space)+1.5rem)] sm:px-6 lg:px-0 lg:pb-6">
      <div>
        {/* Ingen underrubrik (canvasen, godkänt 2026-12-02) — flikarna och korten säger
            vad sidan är. Löftet om larm står vid reglagen, där det kan vara sant. */}
        <SubpageHeader
          title={t("h1")}
          action={
            <CircleButton label={t("findProducts")} href="/produkter">
              <IconPlus size={20} />
            </CircleButton>
          }
          desktopAction={
            <LinkButton href="/produkter" variant="outline">
              <IconPlus size={16} />
              {t("findProducts")}
            </LinkButton>
          }
        />
      </div>

      {/* ⛔ Banner FÖRE bevakningarna, inte efter: set-bevakning och restock-
          reglaget nedan är helt beroende av de pausade larmen. Ser användaren
          listan först läser den som fungerande. */}
      {/* Banderollen avgör SJÄLV vilket besked som gäller (restock, prislarm eller båda)
          och renderar ingenting när ingendera är pausad — se restock-paused-banner.tsx. */}
      <RestockPausedBanner />

      {rows.length === 0 && setWatches.length === 0 ? (
        // Tomläget gäller bara när INGENTING bevakas.
        <EmptyState
          icon={<IconBell size={32} />}
          title={t("emptyTitle")}
          description={t("emptyDesc")}
          action={<LinkButton href="/produkter">{t("exploreProducts")}</LinkButton>}
        />
      ) : (
        <div>
          <WatchlistTable
            initialItems={rows}
            initialSets={setWatches.map((s) => ({
              setId: s.setId,
              name: s.name,
              series: s.series,
              logoUrl: s.logoUrl,
              sealedCount: s.sealedCount,
              inStockCount: s.inStockCount,
              isPaused: s.isPaused,
            }))}
            isPro={session.user.isPro}
            restockPaused={restockPaused}
            missed={missed}
          />
        </div>
      )}

      {/* Larmhistoriken — hopfälld längst ned, en uppslagning och ingen egen flik. */}
      <details className="group border-t border-surface-border">
        <summary className="flex h-[60px] cursor-pointer list-none items-center justify-between text-base font-semibold text-ink [&::-webkit-details-marker]:hidden">
          {t("alertHistory")}
          <IconChevronDown size={18} className="text-ink-muted transition-transform group-open:rotate-180" />
        </summary>
        {alerts.items.length === 0 ? (
          <p className="border-t border-surface-border py-6 text-sm text-ink-muted">{t("noAlerts")}</p>
        ) : (
          <ul>
            {alerts.items.map((a) => (
              <li
                key={a.id}
                className="flex min-h-16 items-center justify-between gap-3 border-t border-surface-border py-2.5"
              >
                <span className="flex min-w-0 flex-col gap-[3px]">
                  <span className="text-[15px] font-medium leading-[1.3] text-ink">{a.message}</span>
                  <span className="text-[13px] text-ink-muted">
                    {t("triggered", { when: formatRelative(a.triggeredAt, locale) })}
                    {a.sentAt ? t("sentSuffix", { when: formatDateTime(a.sentAt, locale) }) : ""}
                  </span>
                </span>
                <span className="shrink-0 text-[13px] text-[#d4d4d8]">
                  {t((ALERT_STATUS[a.status] ?? ALERT_STATUS.PENDING).labelKey)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
    </SwipeBack>
  );
}
