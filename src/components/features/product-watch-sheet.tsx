"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/format";
import { alertCopyKey } from "@/lib/alert-copy";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { isPrice, priceAlertPolicy } from "@/lib/price-alert-rule";
import { priceAlertsPausedClient } from "@/lib/price-alerts-pause";
import { restockAlertsPausedClient } from "@/lib/restock-alerts-pause";
import { FREE_RESTOCK_ALERT_DELAY_MINUTES } from "@/lib/free-restock-alert";
import { useLiveOffers } from "@/components/features/live-product-pricing";
import {
  WATCH_PERCENTS,
  headlinePriceOre,
  parseOwnTargetOre,
  percentTargetOre,
  pickForTarget,
  type WatchPick,
} from "@/components/features/product-watch-target";
import {
  SHEET_V2_PANEL,
  SheetV2Backdrop,
  SheetV2Body,
  SheetV2Chip,
  SheetV2Heading,
  SheetV2Primary,
  SheetV2ProMark,
  SheetV2Row,
  SheetV2Switch,
} from "@/components/features/sheet-v2-parts";

/** Den bevakningsrad produktsidan känner till — det arket redigerar. */
export interface ProductWatchState {
  id: string;
  priceAlert: boolean;
  restockAlert: boolean;
  /** Öre, eller null när inget målpris är satt. */
  targetPrice: number | null;
}

export interface ProductWatchInput {
  priceAlert: boolean;
  restockAlert: boolean;
  targetPrice: number | null;
}

interface ProductWatchSheetProps {
  open: boolean;
  onClose: () => void;
  productTitle: string;
  /** Null = produkten bevakas inte ännu → arket skapar; annars redigerar det. */
  current: ProductWatchState | null;
  /** Gratiskonto → prislarmet är låst (Pro-förmån), produkten sparas ändå. */
  isPro: boolean;
  saving: boolean;
  onSave: (input: ProductWatchInput) => void;
  onRemove: () => void;
  /**
   * Dagens pris i öre ("Nu 3 136 kr" + procentvalens bas). Utelämnad = arket läser
   * rubrikpriset ur produktsidans butiksrader (`LivePricingProvider`) själv.
   */
  currentPrice?: number | null;
}

/**
 * Läser rubrikpriset ur produktsidans butiksrader och lämnar det uppåt. Arket öppnas i dag
 * bara inifrån `LivePricingProvider`; ritas det någon gång utanför den kastar kroken, felgränsen
 * runt proben fångar det och arket fungerar utan dagens pris ("Varje prisfall" + "Eget pris").
 */
function LivePriceProbe({ onPrice }: { onPrice: (ore: number | null) => void }) {
  const offers = useLiveOffers();
  const ore = useMemo(() => headlinePriceOre(offers), [offers]);
  useEffect(() => {
    onPrice(ore);
  }, [ore, onPrice]);
  return null;
}

/**
 * ETT ark för hela bevakningen av en produkt (ägarbeslut 2026-09-06; nytt utseende
 * 2026-12-01, skissen "KORTVYN: BEVAKA").
 *
 * "Bevaka pris" och "Bevaka restock" skriver till SAMMA rad (`@@unique([userId,
 * productId])` med flaggorna `priceAlert`/`restockAlert` + ett målpris). Här väljer
 * man båda i ett svep, ändrar dem senare på samma ställe och kan sluta bevaka utan
 * att gå till Bevakningar.
 *
 * PRISFALL har fem val. "Varje prisfall" = inget målpris (prisfall-läget i
 * `lib/price-alert-rule.ts`: rutan säger regeln ur policyns egna tal). "−5/−10/−20 %"
 * och "Eget pris" fyller i samma `targetPrice` som arket alltid sparat — rutan under
 * brickorna visar exakt vilket pris som larmar.
 *
 * ⛔ PAUSERNA ÄR COPY, INTE LÅS: en pausad larmtyp går fortfarande att välja (raden
 * sparas och larmar när pausen hävs), men raden SÄGER att den är pausad. Vaktat av
 * price-alert-pause.test.ts / restock-pause-copy.test.ts.
 *
 * Gratiskonto: prisfall-raden bär PRO-märket i stället för reglaget och öppnar
 * paywall-arket; "Tillbaka i lager" går att slå på — det är gratiskontots ena larm
 * (lib/free-restock-alert.ts; servern nekar ett andra med FREE_RESTOCK_ALERT_LIMIT
 * och anroparen öppnar paywall-arket). ⛔ Ingen Pro-uppsäljning när låset beror på
 * en paus: skicka ingen till kassan för något vi stängt av.
 */
export function ProductWatchSheet({
  open,
  onClose,
  productTitle,
  current,
  isPro,
  saving,
  onSave,
  onRemove,
  currentPrice,
}: ProductWatchSheetProps) {
  const t = useTranslations("Detail");
  const router = useRouter();
  const pricePaused = priceAlertsPausedClient();
  const restockPaused = restockAlertsPausedClient();
  const policy = useMemo(() => priceAlertPolicy(), []);

  const [liveOre, setLiveOre] = useState<number | null>(null);
  const shownOre = currentPrice !== undefined ? currentPrice : liveOre;
  /** Dagens pris, eller null när inget pris finns (0 kr är inget pris). */
  const nowOre = isPrice(shownOre) ? shownOre : null;
  const nowRef = useRef(nowOre);
  nowRef.current = nowOre;

  const [priceOn, setPriceOn] = useState(true);
  const [restockOn, setRestockOn] = useState(true);
  const [pick, setPick] = useState<WatchPick>("every");
  const [own, setOwn] = useState("");
  const [invalid, setInvalid] = useState(false);
  const ownRef = useRef<HTMLInputElement>(null);

  // Utgångsläget läses in varje gång arket öppnas: den sparade raden om den finns,
  // annars båda larmen på (databasens default) och inget målpris. Ett sparat målpris
  // visas som sitt procentval när det är exakt det valets pris i dag, annars som eget.
  useEffect(() => {
    if (!open) return;
    const saved = current?.targetPrice ?? null;
    const nextPick = pickForTarget(saved, nowRef.current);
    setPriceOn(current?.priceAlert ?? true);
    setRestockOn(current?.restockAlert ?? true);
    setPick(nextPick);
    setOwn(nextPick === "own" && saved != null ? String(saved / 100).replace(".", ",") : "");
    setInvalid(false);
  }, [open, current]);

  // Gratiskonto: PRISLARMET är låst (Pro), restock-raden är gratiskontots ena larm.
  const locked = !isPro;

  // Procentvalen som går att erbjuda: bara de vars avrundade mål hamnar UNDER dagens pris.
  const percents = WATCH_PERCENTS.filter((p) => percentTargetOre(nowOre, p) != null);
  const percentTarget = pick !== "every" && pick !== "own" ? percentTargetOre(nowOre, pick) : null;
  // Ett procentval som inte längre går att räkna (priset försvann) faller tillbaka på "Varje prisfall".
  const shownPick: WatchPick = pick !== "every" && pick !== "own" && percentTarget == null ? "every" : pick;

  function submit() {
    if (locked) {
      onSave({ priceAlert: false, restockAlert: restockOn, targetPrice: null });
      return;
    }
    let targetPrice: number | null = null;
    if (priceOn) {
      if (shownPick === "own") {
        const parsed = parseOwnTargetOre(own);
        if (parsed === "invalid") {
          setInvalid(true);
          ownRef.current?.focus();
          return;
        }
        targetPrice = parsed;
      } else if (shownPick !== "every") {
        targetPrice = percentTarget;
      }
    }
    onSave({ priceAlert: priceOn, restockAlert: restockOn, targetPrice });
  }

  function choose(next: WatchPick) {
    setInvalid(false);
    if (next !== "own") {
      setPick(next);
      return;
    }
    // Fältet ska få fokus I SAMMA tryck (iOS öppnar bara tangentbordet då).
    flushSync(() => setPick("own"));
    ownRef.current?.focus();
  }

  const ownPlaceholder = t("watchOwnPlaceholder");
  const nowText = nowOre != null ? t("watchPriceNow", { price: formatPrice(nowOre) }) : null;
  const priceSub = pricePaused
    ? t(alertCopyKey("watchPriceOptionHint", true))
    : nowOre != null
      ? t("watchPriceOptionHintNow", { price: formatPrice(nowOre) })
      : t(alertCopyKey("watchPriceOptionHint", false));
  const restockSub = restockPaused
    ? t(alertCopyKey("watchRestockOptionHint", true))
    : locked
      ? t("watchRestockOptionHintFree", { minutes: FREE_RESTOCK_ALERT_DELAY_MINUTES })
      : t(alertCopyKey("watchRestockOptionHint", false));

  return (
    <>
      {currentPrice === undefined && (
        <ErrorBoundary name="watch-sheet-live-price">
          <LivePriceProbe onPrice={setLiveOre} />
        </ErrorBoundary>
      )}
      <BottomSheet
        open={open}
        bare
        title={t("watchSheetTitle")}
        onClose={onClose}
        closeLabel={t("watchSheetClose")}
        background={<SheetV2Backdrop />}
        panelClassName={SHEET_V2_PANEL}
        footer={
          <div className="px-0.5">
            <SheetV2Primary onClick={submit} disabled={saving}>
              {t("watchSheetSave")}
            </SheetV2Primary>
            {/* Sluta bevaka — härifrån, inte via Bevakningar-fliken (ägaren 2026-09-06). */}
            {current && (
              <button
                type="button"
                onClick={onRemove}
                disabled={saving}
                className="mt-1 h-12 w-full text-[15px] font-semibold text-ink/80 transition-colors hover:text-ink disabled:opacity-50"
              >
                {t("watchSheetRemove")}
              </button>
            )}
          </div>
        }
      >
        <SheetV2Body>
          <SheetV2Heading kicker={productTitle} title={t("watchSheetTitle")} className="pb-1.5" />

          {locked ? (
            // Låst rad. PRO-märket + paywall-arket — men aldrig när låset beror på en paus.
            <SheetV2Row
              label={t("watchPriceOption")}
              sub={priceSub}
              disabled={pricePaused}
              onClick={() => openPaywallOrNavigate(router, { source: "product-watch-sheet" })}
              trailing={pricePaused ? <SheetV2Switch on={false} dim /> : <SheetV2ProMark>{t("watchProMark")}</SheetV2ProMark>}
            />
          ) : (
            <SheetV2Row
              label={t("watchPriceOption")}
              sub={priceSub}
              checked={priceOn}
              onClick={() => setPriceOn((v) => !v)}
              trailing={<SheetV2Switch on={priceOn} />}
            />
          )}

          {priceOn && !locked && (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <SheetV2Chip on={shownPick === "every"} onClick={() => choose("every")}>
                  {t("watchChipEvery")}
                </SheetV2Chip>
                {percents.map((p) => (
                  <SheetV2Chip key={p} on={shownPick === p} onClick={() => choose(p)}>
                    {t("watchChipPercent", { percent: p })}
                  </SheetV2Chip>
                ))}
                <SheetV2Chip on={shownPick === "own"} onClick={() => choose("own")}>
                  {t("watchChipOwn")}
                </SheetV2Chip>
              </div>

              {/* Rutan säger exakt när larmet går. */}
              <div className="mb-1.5 mt-2.5 flex min-h-[66px] items-center justify-between gap-3 rounded-2xl bg-ink/[0.06] px-4 py-2.5 focus-within:ring-1 focus-within:ring-holo-cyan/40">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className={cn("text-xs leading-[1.25]", invalid ? "text-fall" : "text-ink-muted")}>
                    {invalid ? t("invalidPriceDesc") : shownPick === "every" ? t("watchEveryLabel") : t("watchTargetLabel")}
                  </span>
                  {shownPick === "own" ? (
                    <span className="flex items-baseline gap-1.5">
                      <input
                        ref={ownRef}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={own}
                        placeholder={ownPlaceholder}
                        aria-label={t("watchOwnAria")}
                        aria-invalid={invalid || undefined}
                        onChange={(e) => {
                          setOwn(e.target.value);
                          setInvalid(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            submit();
                          }
                        }}
                        // Fältet är så brett som sitt innehåll (högst skissens 130 px), så "kr" står intill talet.
                        style={{ width: `${own ? own.length + 1 : ownPlaceholder.length}ch` }}
                        className="h-7 max-w-[130px] bg-transparent p-0 text-xl font-bold tabular-nums tracking-[-0.02em] text-ink outline-none placeholder:text-ink-faint"
                      />
                      <span className="text-sm text-ink-muted">{t("watchOwnUnit")}</span>
                    </span>
                  ) : (
                    <span className="text-xl font-bold leading-[1.2] tracking-[-0.02em] tabular-nums text-ink">
                      {shownPick === "every"
                        ? t("watchEveryValue", { percent: policy.minPercent, amount: formatPrice(policy.minOre) })
                        : formatPrice(percentTarget)}
                    </span>
                  )}
                </div>
                {nowText && (
                  <span className="shrink-0 whitespace-nowrap text-[13px] tabular-nums text-ink-muted">{nowText}</span>
                )}
              </div>
            </>
          )}

          <SheetV2Row
            label={t("watchRestockOption")}
            sub={restockSub}
            checked={restockOn}
            onClick={() => setRestockOn((v) => !v)}
            trailing={<SheetV2Switch on={restockOn} />}
          />
        </SheetV2Body>
      </BottomSheet>
    </>
  );
}
