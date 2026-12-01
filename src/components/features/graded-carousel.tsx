"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { formatPrice } from "@/lib/format";
import { openPaywallOrNavigate, type PaywallCardPreview } from "@/lib/paywall";
import { ISSUER_LABELS, formatGrade, type GradingIssuer } from "@/lib/graded-listing";
import { buildGradedCards, cellSold, defaultGrade, type GradedGradeCell, type GradedIssuerCard } from "@/lib/graded-merge";
import type { GradedSummary } from "@/services/graded";
import { ProductDetailSheet } from "@/components/features/product-detail-sheet";
import { IconChevronDown, IconLock } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

export interface GradedSelection {
  issuer: GradingIssuer;
  gradeTenths: number;
}

/**
 * BETYGSBRICKORNA (kortvyn KV-E10, ägarbeslut 2026-12-01): en svepbar rad direkt
 * ÖVER kurvan, en bricka per graderingsbolag — ingen "Ograderad"-bricka. Tre rader
 * per bricka: bolag + betyg ("PSA 10"), det SÅLDA priset, och "Till salu X kr"
 * (lägsta begärda) eller "Inga annonser" / "Inga sålda".
 *
 *   tryck på en bricka          ⇒ den väljs (turkos kant + ton, liten pil) och kurvan
 *                                 under blir det betygets kurva
 *   tryck på den VALDA brickan  ⇒ betygen som ett RUTNÄT i ett ark, fyra per rad:
 *                                 siffran stor, sålt pris litet under ("–" = inga
 *                                 sålda), det valda turkost; ett val stänger arket
 *   tillbaka till ograderat     ⇒ krysset bredvid kurvans rubrik (product-price-card)
 *
 * Varje bolag minns sitt betyg och öppnar på bästa betyget med ett pris (`defaultGrade`:
 * högsta med sålda affärer, annars högsta med ett begärt pris).
 *
 * ⛔ PRISET I BRICKAN ÄR SÅLT (ägarbeslut 2026-10-15): medianen av SÅLDA affärer för
 *    betyget, eBay först, Tradera som reserv (`cellSold`). Begärt står alltid MÄRKT
 *    "Till salu" på raden under — aldrig som brickans stora tal. Förut stod begärt
 *    först, och en ensam eBay-annons à 729 857 kr blev PSA 9-rutan på Gardevoir LV.X.
 * ⛔ GRADERADE PRISER ÄR PRO (ägarbeslut 2026-09-17). Talen finns bara hos Pro
 *    (payloaden bär en teaser utan pris); en låst bricka VÄLJER INGENTING — den säljer.
 * ⛔ Ingen rad utan data — tomt → null. Bara betyg som har minst en källa går att välja.
 *    Raden bleeder med sidans luft.
 * Antalet affärer/annonser står inte längre i klartext (designen visar bara priserna);
 * de följer med som `title` på brickan och rutan.
 */
export function GradedCarousel({
  graded,
  teaser,
  isPro,
  selected,
  onSelect,
  paywallPreview,
  className,
}: {
  /** Pro: hela sammanställningen (hämtad ur den plangrindade routen). Annars tom. */
  graded: GradedSummary | undefined;
  /** Vilka (bolag, betyg) som finns — utan tal. De låsta brickorna ritas ur den. */
  teaser: { issuer: string; gradeTenths: number }[];
  isPro: boolean;
  selected: GradedSelection | null;
  onSelect: (sel: GradedSelection | null) => void;
  /** Kortet till Pro-arkets hjälte (A+). */
  paywallPreview?: PaywallCardPreview;
  /** Radens yttre luft — sätts av vyn, och ritas bara när raden har något att visa. */
  className?: string;
}) {
  const t = useTranslations("Detail");
  const router = useRouter();
  const cards = useMemo(
    () => buildGradedCards(graded?.asks ?? [], graded?.rows ?? [], graded?.history ?? []),
    [graded]
  );
  const sell = () => openPaywallOrNavigate(router, { source: "graded", preview: paywallPreview });
  // Aktivt betyg per bolag — brickan minns sitt betyg även när ett annat bolag är valt.
  const [active, setActive] = useState<Record<string, number>>({});
  const [sheetIssuer, setSheetIssuer] = useState<GradingIssuer | null>(null);
  // Arket behåller sitt innehåll medan det glider ned.
  const [lastSheetIssuer, setLastSheetIssuer] = useState<GradingIssuer | null>(null);

  if (!isPro) {
    if (teaser.length === 0) return null;
    return (
      <div className={className}>
        <div data-swipe-ignore className={RAIL} role="group" aria-label={t("gradedPricesTitle")}>
          {teaser.map((tz) => (
            <button
              key={tz.issuer}
              type="button"
              onClick={sell}
              title={t("gradedProOnly")}
              className={cn(CHIP, CHIP_OFF)}
            >
              <span className="whitespace-nowrap text-[13px] font-semibold text-ink/85">
                {issuerLabel(tz.issuer as GradingIssuer)} {formatGrade(tz.gradeTenths)}
              </span>
              <span className="flex items-center gap-1.5 text-base font-bold text-ink">
                <IconLock size={14} />
                Pro
              </span>
              <span className="whitespace-nowrap text-xs text-ink-muted">
                {t("gradedSoldLabel")} · {t("gradedAskLabel")}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (cards.length === 0) return null;

  const gradeOf = (card: GradedIssuerCard) => active[card.issuer] ?? defaultGrade(card);
  const cellOf = (card: GradedIssuerCard) =>
    card.grades.find((g) => g.gradeTenths === gradeOf(card)) ?? card.grades[0];
  const sheetCard = cards.find((c) => c.issuer === (sheetIssuer ?? lastSheetIssuer)) ?? null;

  return (
    <div className={className}>
      {/* data-swipe-ignore: raden äger sitt vågräta drag — utan den tolkar
          produkt-overlayn svepet som "tillbaka" (samma som Tradera-skenan). */}
      <div data-swipe-ignore className={RAIL} role="group" aria-label={t("gradedPricesTitle")}>
        {cards.map((card) => {
          const cell = cellOf(card);
          const on = selected?.issuer === card.issuer;
          const sold = cellSold(cell);
          return (
            <button
              key={card.issuer}
              type="button"
              aria-pressed={on}
              aria-haspopup={on ? "dialog" : undefined}
              title={countsTitle(cell, t)}
              onClick={() => {
                if (on) {
                  setSheetIssuer(card.issuer);
                  setLastSheetIssuer(card.issuer);
                } else {
                  onSelect({ issuer: card.issuer, gradeTenths: cell.gradeTenths });
                }
              }}
              className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
            >
              <span
                className={cn(
                  "flex items-center gap-1 whitespace-nowrap text-[13px] font-semibold",
                  on ? "text-holo-cyan" : "text-ink/85"
                )}
              >
                {issuerLabel(card.issuer)} {formatGrade(cell.gradeTenths)}
                {on && <IconChevronDown size={12} strokeWidth={2.6} />}
              </span>
              <span
                data-price
                className={cn(
                  "whitespace-nowrap text-base font-bold tabular-nums",
                  sold ? "text-ink" : "text-ink-faint"
                )}
              >
                {sold ? formatPrice(sold.medianOre) : "–"}
              </span>
              <span className="whitespace-nowrap text-xs text-ink-muted">
                {cell.ask
                  ? t("gradedChipAsk", { price: formatPrice(cell.ask.priceOre) })
                  : sold
                    ? t("gradedNoAsks")
                    : t("gradedNoSold")}
              </span>
            </button>
          );
        })}
      </div>

      {/* Betygen som rutnät — öppnas av ett tryck på den VALDA brickan. */}
      <ProductDetailSheet
        open={sheetIssuer !== null}
        title={sheetCard ? t("gradedGridTitle", { issuer: issuerLabel(sheetCard.issuer) }) : t("gradedColGrade")}
        closeLabel={t("watchSheetClose")}
        onClose={() => setSheetIssuer(null)}
      >
        {sheetCard && (
          <div className="grid grid-cols-4 gap-2">
            {sheetCard.grades.map((g) => {
              const on = g.gradeTenths === gradeOf(sheetCard);
              const sold = cellSold(g);
              return (
                <button
                  key={g.gradeTenths}
                  type="button"
                  aria-pressed={on}
                  title={countsTitle(g, t)}
                  onClick={() => {
                    setActive((prev) => ({ ...prev, [sheetCard.issuer]: g.gradeTenths }));
                    onSelect({ issuer: sheetCard.issuer, gradeTenths: g.gradeTenths });
                    setSheetIssuer(null);
                  }}
                  className={cn(
                    "flex h-[68px] flex-col items-center justify-center gap-0.5 rounded-2xl border transition-colors",
                    on ? CHIP_ON : CHIP_OFF
                  )}
                >
                  <span className={cn("text-xl font-bold tabular-nums", on ? "text-holo-cyan" : "text-ink")}>
                    {formatGrade(g.gradeTenths)}
                  </span>
                  <span className="whitespace-nowrap text-xs tabular-nums text-ink-muted">
                    {sold ? formatPrice(sold.medianOre) : "–"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </ProductDetailSheet>
    </div>
  );
}

/** Raden: svepbar, utan rullist, bleeder med sidans luft (10 px) på telefon. */
const RAIL =
  "-mx-2.5 flex gap-2 overflow-x-auto px-2.5 lg:mx-0 lg:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const CHIP =
  "flex min-w-[104px] shrink-0 flex-col gap-0.5 rounded-2xl border px-3.5 py-2.5 text-left transition-colors";
const CHIP_ON = "border-holo-cyan/50 bg-holo-cyan/10";
const CHIP_OFF = "border-transparent bg-white/[0.06] hover:bg-white/[0.09]";

function issuerLabel(issuer: GradingIssuer): string {
  return ISSUER_LABELS[issuer] ?? issuer;
}

/** "12 affärer · 4 annonser" — antalen bakom brickans tal (hovertext/skärmläsare). */
function countsTitle(cell: GradedGradeCell, t: ReturnType<typeof useTranslations<"Detail">>): string | undefined {
  const sold = cellSold(cell);
  const parts = [
    sold ? t("gradedSampleCount", { count: sold.count }) : null,
    cell.ask ? t("gradedAskListingCount", { count: cell.ask.listingCount }) : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
