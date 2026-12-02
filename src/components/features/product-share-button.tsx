"use client";

/**
 * "Dela" på produktvyn (2026-10-06): cirkeln uppe till höger på scenen öppnar en
 * story-bild med produktbilden, rubrikpriset, 30-dagarsförändringen och grafen
 * (`renderProductShareCard`), och en liggande variant att svepa till
 * (`renderProductWideShareCard`, 2026-10-06). Inloggade får sin personliga inbjudningslänk i
 * sidfoten — samma ark och regler som skanningens delningskort.
 *
 * ⛔ Bilden visar exakt vyns tal: `stats.lowestPrice` (rubrikpriset), `change30`
 *    och `chartData`. Saknas priset utelämnas raden — aldrig "0 kr".
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { ProductDetailData } from "@/services/products";
import { ProductDetailSheet } from "@/components/features/product-detail-sheet";
import { CircleButton } from "@/components/ui/back-circle";
import { IconShare } from "@/components/ui/icons";
import { ShareCardPanel } from "@/components/features/share-card-panel";
import { renderProductShareCard, renderProductWideShareCard, type ProductShareInput } from "@/lib/share-card";
import { shareChartWindow, shareChangeFromPercent } from "@/lib/share-card-data";
import { formatPrice } from "@/lib/format";

export function ProductShareButton({
  data,
  categoryLabel,
  className,
}: {
  data: ProductDetailData;
  categoryLabel: string;
  className?: string;
}) {
  const t = useTranslations("ShareCard");
  const [open, setOpen] = useState(false);
  // Innehållet ligger kvar medan arket glider ned (som Samlingens delningsark) — annars
  // töms arket i samma ögonblick som det börjar röra sig.
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (open) {
      setLive(true);
      return;
    }
    const id = window.setTimeout(() => setLive(false), 450);
    return () => window.clearTimeout(id);
  }, [open]);

  const chart = shareChartWindow(data.chartData, 90);
  const change = shareChangeFromPercent(data.change30, t("period30"));
  const input = (domain: string): ProductShareInput => ({
    imageUrl: data.imageUrl,
    name: data.title,
    subtitle: [data.set?.name, categoryLabel].filter(Boolean).join(" · "),
    shape: data.category === "SINGLE_CARD" ? "card" : "box",
    value:
      data.stats.lowestPrice != null && data.stats.lowestPrice > 0
        ? { label: t("productValueLabel"), text: formatPrice(data.stats.lowestPrice) }
        : null,
    change,
    chart: chart.points,
    chartPeriod: t("chartDays", { days: chart.days }),
    footer: { lead: t("productFooterLead"), domain },
  });

  return (
    <>
      <CircleButton label={t("productOpen")} onClick={() => setOpen(true)} className={className}>
        <IconShare size={18} />
      </CircleButton>
      {/* Samma ark som kortvyns övriga (och Samlingens delning, ägaren 2026-12-02): glider som de,
          panel till höger på bred skärm. Lagret ligger över en produktvy öppnad ur skannern. */}
      <ProductDetailSheet open={open} title={t("productTitle")} closeLabel={t("back")} onClose={() => setOpen(false)}>
        {live && (
          <ShareCardPanel
            key={data.slug}
            source="product"
            look="v2"
            previewMax="min(52dvh, 460px)"
            safeBottom
            name={data.title}
            pages={[
              { key: "story", render: (domain) => renderProductShareCard(input(domain)) },
              { key: "wide", wide: true, render: (domain) => renderProductWideShareCard(input(domain)) },
            ]}
          />
        )}
      </ProductDetailSheet>
    </>
  );
}
