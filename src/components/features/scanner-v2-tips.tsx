"use client";

/**
 * BILDTIPSEN I NYA SKANNERN — "Visningen, ett steg i taget" (ägarens val på canvas 2026-11-28, B-D).
 * I stället för exempelbilder och en punktlista: EN bild som spelar av sig själv, tre steg i tur och ordning.
 *   Ett kort:    kortet glider in i ramen (hörnen blir turkosa) → hålls stilla tills det är skarpt → blänket dras bort
 *   Flera kort:  ränderna i underlaget försvinner → korten får mellanrum → vyn rätas upp till rakt uppifrån
 * Under bilden står stegets rubrik och en rad, tre punkter visar var man är, och "Jag är redo" stänger.
 *
 * Korten i bilden är RIKTIGA Pokémon-kort ur katalogen (ägaren 2026-11-28: "Why doesn't it use pokemon cards?" —
 * tavlan han godkände visade ett; första bygget använde de påhittade korten ur de gamla exempelfotona). Sju
 * katalogbilder sparade som små filer (`public/scan-guide/demo-*.webp`: Pikachu + sex till) så visningen aldrig
 * beror på en bildvärd. ⛔ Råden är SAMMA som i det gamla arket (scanGuide*-texterna); byts ett råd byts det på båda.
 * Reducerad rörelse ⇒ ingen uppspelning: bilden står still och alla tre stegen visas som en lista.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";
import type { ScanGuideMode } from "@/components/features/scan-preparation-sheet";

const STEP_MS = 3200;
const MINIS = [1, 2, 3, 4, 5, 6].map((n) => `/scan-guide/demo-mini-${n}.webp`);

export function ScanTipsV2(props: { open: boolean; initialMode: ScanGuideMode; onClose: () => void }) {
  const t = useTranslations("Scanner");
  const [mode, setMode] = useState<ScanGuideMode>(props.initialMode);
  const [step, setStep] = useState(0);
  const [reduce, setReduce] = useState(false);
  const { open, initialMode } = props;

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setStep(0);
    setReduce(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  }, [open, initialMode]);

  // Uppspelningen går bara medan arket är öppet.
  useEffect(() => {
    if (!open || reduce) return;
    const id = window.setInterval(() => setStep((s) => (s + 1) % 3), STEP_MS);
    return () => window.clearInterval(id);
  }, [open, reduce, mode]);

  const bulk = mode === "bulk";
  const steps: Array<[string, string]> = bulk
    ? [
        [t("v2TipBulk1"), t("v2TipBulk1Body")],
        [t("v2TipBulk2"), t("v2TipBulk2Body")],
        [t("v2TipBulk3"), t("v2TipBulk3Body")],
      ]
    : [
        [t("v2TipSingle1"), t("v2TipSingle1Body")],
        [t("v2TipSingle2"), t("v2TipSingle2Body")],
        [t("v2TipSingle3"), t("v2TipSingle3Body")],
      ];
  const tab = (key: ScanGuideMode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === key}
      onClick={() => {
        setMode(key);
        setStep(0);
      }}
      className={cn("flex h-11 items-center text-[15px] font-semibold", mode === key ? "text-ink" : "text-ink-muted")}
    >
      <span className={cn("border-b-2 pb-[5px]", mode === key ? "border-holo-cyan" : "border-transparent")}>{label}</span>
    </button>
  );
  const corner = "absolute h-[22px] w-[22px] border-white/45";
  // Hörnen: steg 1 tänds de när kortet ligger på plats, sedan är de tända.
  const cornerAnim = reduce ? "!border-holo-cyan" : step === 0 ? "animate-[scanv2-tip-corner_0.3s_ease-out_1.6s_both]" : "!border-holo-cyan";

  return (
    <V2Sheet open={open} title={bulk ? t("scanGuideBulkTitle") : t("scanGuideSingleTitle")} closeLabel={t("close")} onClose={props.onClose} hideTitle>
      <div role="group" aria-label={t("scanGuideModeLabel")} className="-mt-1 flex gap-[18px]">
        {tab("single", t("scanGuideSingleTab"))}
        {tab("bulk", t("scanGuideBulkTab"))}
      </div>
      <div className="mt-1 text-[22px] font-bold tracking-tight">{bulk ? t("scanGuideBulkTitle") : t("scanGuideSingleTitle")}</div>

      {/* Scenen monteras om per steg (key) så att stegets animation börjar om från början — och när arket öppnas:
          arket är alltid monterat, och utan `open` i nyckeln hade bocken redan spelat klart innan man såg den. */}
      <div key={`${open ? "open" : "closed"}-${mode}-${reduce ? "still" : step}`} aria-hidden="true" className="relative mt-3.5 h-[236px] overflow-hidden rounded-2xl bg-[#1b1b1e]">
        {open && !bulk && (
          <div className="absolute left-1/2 top-[27px] h-[182px] w-[130px] -translate-x-1/2">
            <span className={cn(corner, cornerAnim, "-left-[9px] -top-[9px] rounded-tl-[12px] border-l-[3px] border-t-[3px]")} />
            <span className={cn(corner, cornerAnim, "-right-[9px] -top-[9px] rounded-tr-[12px] border-r-[3px] border-t-[3px]")} />
            <span className={cn(corner, cornerAnim, "-bottom-[9px] -left-[9px] rounded-bl-[12px] border-b-[3px] border-l-[3px]")} />
            <span className={cn(corner, cornerAnim, "-bottom-[9px] -right-[9px] rounded-br-[12px] border-b-[3px] border-r-[3px]")} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/scan-guide/demo-card.webp"
              alt=""
              className={cn(
                "absolute inset-0 h-[182px] w-[130px] rounded-md object-cover shadow-[0_10px_22px_rgba(0,0,0,0.55)]",
                !reduce && step === 0 && "animate-[scanv2-tip-enter_1.3s_cubic-bezier(.3,1.1,.5,1)_0.35s_both]",
                !reduce && step === 1 && "animate-[scanv2-tip-wobble_2s_ease-out_0.2s_both]"
              )}
            />
            {!reduce && step === 2 && (
              <span className="absolute -left-[60px] top-10 h-[46px] w-[250px] animate-[scanv2-tip-glare_2.2s_ease-in-out_0.3s_both] bg-gradient-to-b from-transparent via-white/90 to-transparent" />
            )}
          </div>
        )}
        {open && bulk && (
          <>
            {!reduce && step === 0 && (
              <span className="absolute inset-0 animate-[scanv2-tip-stripes_2.1s_ease-in-out_0.2s_both] bg-[repeating-linear-gradient(48deg,#3a3a40_0_12px,#1b1b1e_12px_26px)]" />
            )}
            <div className="absolute left-1/2 top-5 h-[196px] w-[226px] -translate-x-1/2">
              <div className={cn("absolute inset-0", !reduce && step === 2 && "animate-[scanv2-tip-flat_2.2s_cubic-bezier(.3,1,.5,1)_0.1s_both]")}>
                {MINIS.map((src, i) => {
                  const col = i % 3;
                  const row = Math.floor(i / 3);
                  return (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={src}
                      src={src}
                      alt=""
                      style={
                        {
                          left: col * 82,
                          top: row * 106,
                          "--ox": `${(1 - col) * 46}px`,
                          "--oy": `${(0.5 - row) * 44}px`,
                          "--or": `${(i - 2.5) * 9}deg`,
                        } as React.CSSProperties
                      }
                      className={cn(
                        "absolute h-[87px] w-[62px] rounded object-cover shadow-[0_5px_12px_rgba(0,0,0,0.5)]",
                        !reduce && step === 1 && "animate-[scanv2-tip-spread_2s_cubic-bezier(.3,1.1,.5,1)_0.1s_both]"
                      )}
                    />
                  );
                })}
              </div>
            </div>
          </>
        )}
        {open && !reduce && (
          <span className="absolute right-3.5 top-3.5 flex h-10 w-10 animate-[scanv2-pop_0.3s_cubic-bezier(.3,1.3,.5,1)_2.2s_both] items-center justify-center rounded-full bg-holo-cyan text-[#04201c]">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
        )}
      </div>

      {reduce ? (
        <ol className="mt-2">
          {steps.map(([title, body], i) => (
            <li key={title} className="flex items-start gap-3.5 border-b border-[#232327] py-3 last:border-b-0">
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-holo-cyan text-[15px] font-bold text-holo-cyan">{i + 1}</span>
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="text-[17px] font-semibold">{title}</span>
                <span className="text-sm leading-[1.4] text-ink-muted">{body}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <div key={`${mode}-${step}`} aria-live="polite" className="mt-3.5 flex min-h-[66px] animate-[scanv2-rise_0.3s_ease-out_both] flex-col gap-1">
            <span className="text-lg font-bold tracking-tight">{steps[step][0]}</span>
            <span className="text-sm leading-[1.4] text-ink-muted">{steps[step][1]}</span>
          </div>
          <div aria-hidden="true" className="mt-1 flex gap-[7px]">
            {[0, 1, 2].map((i) => (
              <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300", i === step ? "w-[22px] bg-holo-cyan" : "w-1.5 bg-white/[0.28]")} />
            ))}
          </div>
        </>
      )}

      <button type="button" onClick={props.onClose} className="mt-4 h-[54px] w-full rounded-full bg-ink text-base font-semibold text-[#0a0a0b]">
        {t("scanGuideReady")}
      </button>
    </V2Sheet>
  );
}
