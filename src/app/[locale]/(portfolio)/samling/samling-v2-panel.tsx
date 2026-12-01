"use client";

/**
 * ARKET I TELEFONEN ÄR EN PANEL TILL HÖGER PÅ BRED SKÄRM (canvasens rad "Samlingen på bred skärm",
 * ägarbeslut 2026-12-01). Samma innehåll, samma egenskaper — bara platsen skiljer:
 *  - telefon: `V2Sheet` (glider upp, dras ned), exakt som i skannern
 *  - bred skärm (lg): en 420 px bred panel som glider in från höger, under sajtens sidhuvud
 *
 * ⛔ Lagret som håller arken/panelerna får bara ta emot tryck när något är öppet — `pointer-events`
 *    ärvs, och bakgrunden (tryck utanför = stäng) sätter ingen egen när den är öppen.
 */
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";

const WIDE = "(min-width: 1024px)";

/** true på bred skärm (lg). Falskt vid första ritningen — arken är ändå stängda då. */
export function useIsWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return wide;
}

export interface SamlingSheetProps {
  open: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  kicker?: string;
  /** Arket ritar sitt eget huvud (kortets ark): rubriken bara för skärmläsare. */
  hideTitle?: boolean;
  /** Telefonen: arket lyfts över tangentbordet. */
  keyboardLift?: boolean;
}

function SidePanel(props: SamlingSheetProps) {
  // Escape stänger den översta öppna panelen.
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      props.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);
  return (
    <>
      <button
        type="button"
        aria-label={props.closeLabel}
        tabIndex={-1}
        onClick={props.onClose}
        className={cn("absolute inset-0 z-[50] h-full w-full bg-black/50 transition-opacity duration-300", props.open ? "opacity-100" : "pointer-events-none opacity-0")}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        aria-hidden={!props.open}
        className={cn(
          "absolute bottom-0 right-0 top-0 z-[51] flex w-[420px] max-w-full flex-col border-l border-white/[0.12] bg-[#121214] text-ink",
          "transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
          props.open ? "translate-x-0" : "pointer-events-none translate-x-[102%]"
        )}
      >
        <button type="button" aria-label={props.closeLabel} tabIndex={props.open ? 0 : -1} onClick={props.onClose} className="absolute left-3 top-2 z-[3] flex h-9 w-9 items-center justify-center rounded-full text-[#d4d4d8] hover:bg-white/[0.06]">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-12 [scrollbar-width:none]">
          {props.kicker && <div className="text-[13px] text-ink-muted">{props.kicker}</div>}
          {!props.hideTitle && <div className="text-[22px] font-bold tracking-tight">{props.title}</div>}
          <div className={props.hideTitle ? "" : "mt-3"}>{props.children}</div>
        </div>
      </div>
    </>
  );
}

/** Ark i telefonen, panel till höger på bred skärm. */
export function SamlingSheet(props: SamlingSheetProps) {
  const wide = useIsWide();
  if (wide) return <SidePanel {...props} />;
  return <V2Sheet {...props} />;
}

/**
 * Lagret arken ligger i. Täcker skärmen i telefonen; på bred skärm börjar det under sajtens
 * sidhuvud (64 px) så att huvudet ligger kvar och går att använda.
 */
export function SamlingSheetLayer(props: { active: boolean; children: ReactNode }) {
  return (
    <div className={cn("fixed inset-0 z-[70] lg:top-16", !props.active && "pointer-events-none")} data-samling-sheets>
      {props.children}
    </div>
  );
}
