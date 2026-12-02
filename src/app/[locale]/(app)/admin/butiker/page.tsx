import { auth, hasRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AdminRequired } from "../admin-required";
import { RetailersClient, type RetailerRow } from "./retailers-client";

export const dynamic = "force-dynamic";

export default async function AdminRetailersPage() {
  const session = await auth();
  if (!session?.user || !hasRole(session.user.role, "ADMIN")) {
    return <AdminRequired />;
  }

  const retailers = await prisma.retailer.findMany({
    include: { _count: { select: { offers: true } } },
    orderBy: { name: "asc" },
  });

  // KLICK PER BUTIK ur analyshändelserna (`retailer_click`, metadata.retailerId).
  // En fråga, bara när admin öppnar sidan. Händelserna buffras upp till 30 min före
  // skrivning (ANALYTICS_FLUSH_MS) och rensas efter 90 d — talen släpar alltså lite.
  const clickRows = await prisma.$queryRaw<
    { retailerId: string; d30: bigint; d7: bigint; ad30: bigint }[]
  >`
    SELECT metadata->>'retailerId' AS "retailerId",
           COUNT(*) AS d30,
           COUNT(*) FILTER (WHERE "createdAt" >= now() - interval '7 days') AS d7,
           COUNT(*) FILTER (WHERE metadata->>'placement' = 'ad') AS ad30
    FROM "AnalyticsEvent"
    WHERE "eventType" = 'retailer_click' AND "createdAt" >= now() - interval '30 days'
    GROUP BY 1`;
  const clicks = new Map(clickRows.map((c) => [c.retailerId, c]));

  const rows: RetailerRow[] = retailers.map((r) => ({
    id: r.id,
    name: r.name,
    websiteUrl: r.websiteUrl,
    country: r.country,
    isActive: r.isActive,
    sourceType: r.sourceType,
    affiliateEnabled: r.affiliateEnabled,
    affiliateParams: r.affiliateParams,
    // Date → sträng HÄR. En Date som passerar server→klient-gränsen är precis den
    // fälla som bitit oss i unstable_cache; formuläret vill ändå ha "YYYY-MM-DD".
    sponsoredUntil: r.sponsoredUntil ? r.sponsoredUntil.toISOString() : null,
    offerCount: r._count.offers,
    clicks30d: Number(clicks.get(r.id)?.d30 ?? 0),
    clicks7d: Number(clicks.get(r.id)?.d7 ?? 0),
    adClicks30d: Number(clicks.get(r.id)?.ad30 ?? 0),
  }));

  return <RetailersClient retailers={rows} />;
}
