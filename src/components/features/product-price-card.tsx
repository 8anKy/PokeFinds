"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { getSharedSession } from "@/lib/client-session";
import { useRouter } from "@/i18n/navigation";
import { hasAuthHint } from "@/lib/auth-hint";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";
import { EmptyState } from "@/components/ui/empty-state";
import { IconChevronDown, IconLock, IconX } from "@/components/ui/icons";
import { SOURCE_ORDER, sourceGate, type SourceKey } from "@/lib/price-graph-sources";
import type { PriceChartSeries } from "@/components/features/price-chart";
import { openPaywallOrNavigate, type PaywallCardPreview } from "@/lib/paywall";
import { ProTextLink } from "@/components/features/pro-cta";
import { ProductDetailSheet } from "@/components/features/product-detail-sheet";

export interface PricePoint {
  date: string; // YYYY-MM-DD
  price: number; // öre
}

/**
 * KÄLLFÄRGERNA — EN PER SORTS KÄLLA (ägarbeslut 2026-12-01, kortvyn KV-E10).
 *
 *   Cardmarket            turkos   — appens accent, och källan rubrikpriset bygger på
 *   annonser / till salu  bärnsten — Tradera-annonser, eBay begärt
 *   sålt                  violett  — Tradera sålt, eBay sålt
 *   CardTrader            neutral ljusgrå
 *
 * Provade mot färgblindhet i canvasrundan (dataviz-validatorn, sämsta par ΔE 17).
 * Turkosen ligger utanför validatorns ljushetsband med flit — den är appens signatur.
 * Identiteten bärs aldrig av färg ensam: legenden och arket "Visa i kurvan" namnger
 * varje källa i text.
 *
 * ⛔ Färgen följer KÄLLAN, aldrig ordningen. Bockar man ur Cardmarket ska Tradera
 *    inte plötsligt bli turkos.
 * ⛔ DEN ENDA PLATSEN MED HEX. Diagrambiblioteket tar färg som värde, inte som klass;
 *    allt annat (rutorna i legenden och arket) ritas med tokens `chart.*` via
 *    `SOURCE_SWATCH`. Värdena måste vara desamma som i tailwind.config.ts —
 *    brand-color-sync.test.ts vaktar.
 * ⚠️ I graderat läge kan eBay sålt och Tradera sålt ritas samtidigt: båda är "sålt"
 *    och får samma violett. Tooltipen och legenden skiljer dem i text.
 */
export const SOURCE_COLORS: Record<SourceKey, string> = {
  cardmarket: "#2dd4bf",
  cardtrader: "#d4d4d8",
  tradera: "#d9890b",
  traderaSold: "#8b7cf6",
  ebay: "#d9890b",
  ebaySold: "#8b7cf6",
};

/** Samma färger som klasser (tokens `chart.*` i tailwind.config.ts). */
const SOURCE_SWATCH: Record<SourceKey, string> = {
  cardmarket: "bg-chart-market",
  cardtrader: "bg-chart-neutral",
  tradera: "bg-chart-ask",
  traderaSold: "bg-chart-sold",
  ebay: "bg-chart-ask",
  ebaySold: "bg-chart-sold",
};

/** Källordning, Pro-grinden och dess dom bor i `@/lib/price-graph-sources`. */
export type { SourceKey };

const PERIODS = [
  { value: "1w", labelKey: "period1w", days: 7 },
  { value: "1m", labelKey: "period1m", days: 30 },
  { value: "3m", labelKey: "period3m", days: 90 },
  { value: "6m", labelKey: "period6m", days: 180 },
  { value: "1y", labelKey: "period1y", days: 365 },
  { value: "max", labelKey: "periodMax", days: Infinity },
] as const;

const DEFAULT = PERIODS.find((p) => p.value === "3m")!;

/**
 * Kurvans ruta. Höjden står i CSS (telefon 168 px, bred skärm 280 px) och diagrammet
 * fyller den — platshållaren nedan har samma mått, så inget flyttar sig när recharts
 * laddats eller sidan hydrerats.
 */
const CHART_BOX = "h-[168px] lg:h-[280px]";

/** Glasplattan: pillen med källorna och krysset bredvid rubriken. */
const GLASS = "border border-white/[0.12] bg-white/[0.08] transition-colors hover:bg-white/[0.12]";

/**
 * Recharts (~100 kB) laddas FÖRST efter att sidan målats, precis som `PriceChartLazy` —
 * men med en platshållare som fyller kortvyns egen ruta (den delade är 300 px hög).
 */
const PriceChart = dynamic(
  () => import("@/components/features/price-chart").then((m) => m.PriceChart),
  {
    ssr: false,
    loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-surface-overlay" aria-hidden />,
  }
);

function withinDays(series: PricePoint[], days: number): PricePoint[] {
  if (!Number.isFinite(days)) return series;
  const cutoff = Date.now() - days * 86_400_000;
  return series.filter((p) => new Date(p.date).getTime() >= cutoff);
}

/**
 * Prishistoriken i kortvyn (KV-E10, ägarbeslut 2026-12-01). Hela serien (alla kända
 * punkter) skickas in EN gång från servern; perioden filtreras i klienten — ingen
 * URL-param (sidan kan därför ISR-cachas) och ingen extra hämtning per periodbyte.
 *
 * EN RAD ÖVERST: rubriken (och krysset tillbaka till ograderat när ett betyg är valt)
 * till vänster, en liten pill med källan/källorna till höger. Pillen öppnar arket
 * "Visa i kurvan" — en rad per källa med färgruta, namn, senaste värde och ett reglage.
 * Perioden står som ord UNDER kurvan; en liten legend följer bara när fler än en
 * källa ritas. Samma uppställning på telefon och bred skärm (där i ett kort).
 */
export function ProductPriceCard({
  title,
  series,
  bySource,
  preferSources,
  paywallPreview,
  onClear,
  clearLabel,
  emptyText,
}: {
  title: string;
  series: PricePoint[];
  /** Alla källors serier. Saknas den ritas `series` som en ensam kurva. */
  bySource?: Partial<Record<SourceKey, PricePoint[]>>;
  /**
   * Vilken källa grafen ÖPPNAR på, i prioritetsordning (första tillgängliga
   * vinner). Graderat läge skickar sålt före begärt (ägaren 2026-09-16: "grafen
   * för graderat ska vara sålt, inte till salu"). Utan prop: Cardmarket, annars
   * första tillgängliga — som förut.
   */
  preferSources?: readonly SourceKey[];
  /** Kortet till Pro-arkets hjälte (A+) när ett låst lager trycks. */
  paywallPreview?: PaywallCardPreview;
  /** Graderat läge: det lilla krysset bredvid rubriken ⇒ tillbaka till ograderat. */
  onClear?: () => void;
  clearLabel?: string;
  /** Visas i stället för kurvan när ingen källa har en enda punkt (ett betyg utan historik). */
  emptyText?: string;
}) {
  const t = useTranslations("Detail");
  const router = useRouter();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(DEFAULT);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Full historik (MAX) är en Pro-förmån. Sidan ISR-cachas → plan läses klient-sida.
  // null/false = ej Pro → MAX låst (klick → prissida). Utloggad räknas som ej Pro.
  const [isPro, setIsPro] = useState(false);
  // Sant först när planen är AVGJORD (utloggad = avgjord direkt). Startkällan
  // nedan kan vara Pro-låst, och reserven får inte väljas innan vi vet.
  const [proKnown, setProKnown] = useState(false);
  useEffect(() => {
    if (!hasAuthHint()) {
      setProKnown(true);
      return;
    }
    void getSharedSession().then((s) => {
      setIsPro(!!s?.user?.isPro);
      setProKnown(true);
    });
  }, []);

  // Bara källor som FAKTISKT har punkter får en rad — en avbockningsbar källa
  // utan data är en död kontroll, och på 5 095 produkter finns bara en källa alls.
  const available = SOURCE_ORDER.filter((k) => (bySource?.[k]?.length ?? 0) > 0);
  /**
   * START: EN källa, inte alla.
   *
   * Cardmarket är förvalet — det är den källa rubriken och det publicerade priset
   * bygger på ("golvet rakt av"), så grafen öppnar på samma tal som står ovanför
   * den. Alla serier påslagna från början gav dessutom ett överlagrat diagram
   * innan besökaren bett om en jämförelse; att lägga TILL en kurva är ett aktivt
   * val, att behöva plocka BORT tre är städning.
   *
   * ⛔ FALLER TILLBAKA PÅ FÖRSTA TILLGÄNGLIGA. Tryckningsvarianterna (reverse
   * holo, boll, 1st Edition) har INGEN Cardmarket-serie alls — CardTrader är hela
   * deras historik. Ett hårdkodat "cardmarket" hade öppnat dem på en tom ruta.
   */
  const [off, setOff] = useState<Set<string>>(() => {
    const primary =
      (preferSources ?? ["cardmarket"]).find((k) => available.includes(k)) ?? available[0];
    return new Set(available.filter((k) => k !== primary));
  });
  // Pro-grinden: Tradera-serierna är låsta för gratisanvändare. Domen är ren och
  // testad — se @/lib/price-graph-sources.
  const { selected, unlocked, isLocked, proGated } = sourceGate(available, off, isPro);
  // Startkällan var Pro-låst för den här besökaren (graderat: sålt är Pro) →
  // öppna på första olåsta i stället för en tom ruta. Körs först när planen är
  // känd, annars hade en Pro-kund fått TVÅ kurvor (reserven + sin egen).
  useEffect(() => {
    if (!proKnown || selected.length > 0 || unlocked.length === 0) return;
    const first = unlocked[0];
    setOff((prev) => {
      const next = new Set(prev);
      next.delete(first);
      return next;
    });
  }, [proKnown, selected.length, unlocked]);

  const filtered = withinDays(series, period.days);
  // Gles historik (t.ex. äldre sealed med en ensam arkivpunkt): har vald period
  // < 2 punkter men hela serien fler → visa hela istället för ett ensamt nuläge.
  const data = filtered.length < 2 && series.length >= 2 ? series : filtered;

  // Valda källor → serier för grafen. Perioden filtreras med samma regel som den
  // enkla serien: hellre hela historiken än en ensam punkt.
  // ⛔ Punkterna ritas som de kommer — ingen utjämning, inget glidande medel.
  const chartSeries: PriceChartSeries[] | undefined = available.length
    ? selected.map((key) => {
        const points = bySource?.[key] ?? [];
        const win = withinDays(points, period.days);
        return {
          key,
          label: t(`source_${key}` as never),
          color: SOURCE_COLORS[key],
          points: win.length < 2 && points.length >= 2 ? points : win,
        };
      })
    : undefined;
  // Enkelserie-vägen (mjuk yta i källans färg, endpoint-prick) används när exakt en
  // källa har punkter i fönstret — den är mer läsbar än en naken linje.
  //
  // ⛔ `series`-PROPEN FÅR INTE VARA RESERVEN NÄR VI HAR KÄLLOR. Den är
  // trendserien (`trendSource` i services/products), och den PEKAR PÅ TRADERA när
  // Cardmarket saknas — dvs precis den kurva som är Pro-låst. Den gamla raden lät
  // dessutom `data` vinna så fort två källor var valda men bara en hade punkter i
  // perioden, och ritade då en serie ingen bockat i. Nu ritas den valda källan;
  // trendserien används bara i legacy-läget helt utan `bySource`.
  const withPoints = chartSeries?.filter((s) => s.points.length > 0) ?? [];
  const chartSingle = available.length
    ? withPoints.length === 1
      ? withPoints[0].points
      : []
    : data;

  function toggleSource(key: SourceKey) {
    // Låst källa väljer INGENTING — den säljer. Samma gest som MAX-perioden.
    // Arket stängs först: Pro-arket ligger i ett lägre lager och hade öppnats bakom.
    if (isLocked(key)) {
      setSheetOpen(false);
      openPaywallOrNavigate(router, { source: "chart-tradera", preview: paywallPreview });
      return;
    }
    setOff((prev) => {
      const next = new Set(prev);
      // Minst en källa måste vara vald — annars står man inför en tom ruta utan
      // att förstå varför.
      if (!next.has(key) && selected.length === 1) return prev;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** Källans senaste punkt (hela serien, inte periodens) — raden i arket. */
  const latestOf = (key: SourceKey): number | null => {
    let best: PricePoint | null = null;
    for (const p of bySource?.[key] ?? []) if (!best || p.date >= best.date) best = p;
    return best?.price ?? null;
  };

  /**
   * Pillen visas så fort det finns mer än EN källa — även när de extra är låsta.
   *
   * ⛔ DE LÅSTA KÄLLORNA GÖMDES FÖRR I ARKET (2026-09-05). OMVÄNT BESLUT 2026-09-09:
   * gömda blev resultatet att en besökare tror att Cardmarket-kurvan är allt som
   * finns. En låst kontroll är det enda stället där funktionen ens går att upptäcka.
   */
  const showSources = !proGated && available.length > 1;
  const sourceLabel =
    selected.length === 1
      ? t(`source_${selected[0]}` as never)
      : selected.length === available.length
        ? t("sourcesAll")
        : t("sourcesCount", { count: selected.length });

  const noData = available.length === 0 && series.length === 0;

  // data-swipe-ignore: horisontellt drag på grafen = tooltip-scrubbing,
  // inte svep-tillbaka (overlayns gest hoppar över den här ytan).
  const chart = proGated ? (
    <EmptyState
      icon={<IconLock size={28} />}
      title={t("traderaProTitle")}
      description={t("traderaProDesc")}
      action={
        <ProTextLink
          source="chart-tradera"
          className="rounded-full bg-holo-cyan/15 px-4 py-1.5 text-xs font-semibold text-holo-cyan transition-colors hover:bg-holo-cyan/25"
        >
          {t("traderaProCta")}
        </ProTextLink>
      }
    />
  ) : noData && emptyText ? (
    <p className="py-1 text-sm leading-relaxed text-ink-muted">{emptyText}</p>
  ) : noData ? (
    <PriceChart data={[]} quiet />
  ) : (
    <div data-swipe-ignore className={CHART_BOX}>
      <PriceChart data={chartSingle} series={chartSeries} quiet height="100%" className="h-full" />
    </div>
  );

  return (
    <section aria-label={title}>
      <div className="flex min-h-10 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <h2 className="truncate text-lg font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              aria-label={clearLabel}
              className={cn(GLASS, "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink")}
            >
              <IconX size={14} />
            </button>
          )}
        </div>
        {showSources && (
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            aria-label={`${t("sourcesSheetTitle")}: ${sourceLabel}`}
            className={cn(
              GLASS,
              "flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full pl-3.5 pr-3 text-sm font-semibold text-ink"
            )}
          >
            {sourceLabel}
            <IconChevronDown size={14} className="text-ink-muted" />
          </button>
        )}
      </div>

      <div className="mt-2">{chart}</div>

      {!noData && !proGated && (
        <div className="mt-1 flex justify-between lg:justify-start lg:gap-1" role="group" aria-label="Period">
          {PERIODS.map((p) => {
            const locked = p.value === "max" && !isPro;
            const on = p.value === period.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() =>
                  locked ? openPaywallOrNavigate(router, { source: "chart-max", preview: paywallPreview }) : setPeriod(p)
                }
                aria-current={on ? "true" : undefined}
                title={locked ? t("maxProOnly") : undefined}
                className={cn(
                  "flex h-11 min-w-11 items-center justify-center px-1.5 text-[13px] font-semibold transition-colors",
                  on ? "text-ink" : locked ? "text-ink-faint hover:text-ink-muted" : "text-ink-muted hover:text-ink"
                )}
              >
                <span
                  className={cn(
                    "flex items-center gap-1 border-b-2 pb-[5px]",
                    on ? "border-holo-cyan" : "border-transparent"
                  )}
                >
                  {locked && <IconLock size={11} />}
                  {t(p.labelKey)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Legenden: bara när fler än en källa ritas. Färgen sitter på rutan, texten bär ink. */}
      {!proGated && selected.length > 1 && (
        <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink/85">
          {selected.map((key) => (
            <span key={key} className="flex items-center gap-[7px] whitespace-nowrap">
              <span aria-hidden="true" className={cn("h-[3px] w-4 shrink-0 rounded-sm", SOURCE_SWATCH[key])} />
              {t(`source_${key}` as never)}
            </span>
          ))}
        </div>
      )}

      {showSources && (
        <ProductDetailSheet
          open={sheetOpen}
          title={t("sourcesSheetTitle")}
          closeLabel={t("watchSheetClose")}
          onClose={() => setSheetOpen(false)}
        >
          <div className="flex flex-col">
            {available.map((key) => {
              const locked = isLocked(key);
              const on = !locked && !off.has(key);
              const latest = locked ? null : latestOf(key);
              return (
                <button
                  key={key}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  title={locked ? t("traderaProOnly") : undefined}
                  onClick={() => toggleSource(key)}
                  className="flex min-h-[68px] items-center gap-3.5 border-b border-white/[0.08] text-left"
                >
                  <span
                    aria-hidden="true"
                    className={cn("h-[3px] w-[22px] shrink-0 rounded-sm", SOURCE_SWATCH[key], locked && "opacity-40")}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-base font-semibold text-ink">{t(`source_${key}` as never)}</span>
                    <span className="text-[13px] tabular-nums text-ink-muted">
                      {locked ? "Pro" : latest != null ? t("sourceLatest", { price: formatPrice(latest) }) : "–"}
                    </span>
                  </span>
                  {locked ? (
                    <span className="flex h-8 w-[52px] shrink-0 items-center justify-center text-ink-muted">
                      <IconLock size={18} />
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200",
                        on ? "bg-holo-cyan" : "bg-white/[0.16]"
                      )}
                    >
                      <span
                        className={cn(
                          "absolute left-[3px] top-[3px] h-[26px] w-[26px] rounded-full bg-ink transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                          on && "translate-x-5"
                        )}
                      />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setSheetOpen(false)}
            className="mt-4 h-[52px] w-full rounded-full bg-ink text-base font-semibold text-surface transition-transform active:scale-[0.98]"
          >
            {t("sheetDone")}
          </button>
        </ProductDetailSheet>
      )}
    </section>
  );
}
