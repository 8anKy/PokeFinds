"use client";

/**
 * Delarna i det nya utseendets ark (produktvyns "Bevaka" och "Något fel?", 2026-12-01).
 *
 * Arken ligger i appens gemensamma bottenark (`ui/bottom-sheet.tsx` — handtag, svep nedåt,
 * tangentbordslyft, lager); härifrån kommer bara FORMEN: den grå panelen, rubriken med
 * varans namn över, raden med reglage, brickorna och den vita huvudknappen. Måtten följer
 * den godkända skissen (work/app-redesign-canvas/tpl/p.sheets.html).
 *
 * Färgerna är tokens: vitt = `ink`, turkos = `holo-cyan` (enda accenten: på / valt),
 * glasytor = `ink` med låg täckning.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** `panelClassName` till BottomSheet: rundare överkant med hårlinje; 448 px bred på bred skärm. */
export const SHEET_V2_PANEL = "rounded-t-[28px] border-t border-ink/[0.12] sm:mx-auto sm:w-full sm:max-w-md";

/** `background` till BottomSheet: lyfter den svarta panelen till arkens mörkgrå. */
export function SheetV2Backdrop() {
  return <div className="h-full w-full bg-ink/[0.07]" />;
}

/** Bottenarket har 18 px luft i sidled, skissen 20. */
export function SheetV2Body({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("px-0.5 text-ink", className)}>{children}</div>;
}

/** Varans namn (litet, grått, en rad) över arkets rubrik. */
export function SheetV2Heading({ kicker, title, className }: { kicker?: string | null; title: string; className?: string }) {
  return (
    <div className={className}>
      {kicker ? <p className="truncate text-[13px] leading-[1.25] text-ink-muted">{kicker}</p> : null}
      <h2 className="mt-0.5 text-[22px] font-bold leading-[1.2] tracking-[-0.02em] text-ink">{title}</h2>
    </div>
  );
}

/** Reglaget: 52 × 32, turkost när det är på. */
export function SheetV2Switch({ on, dim = false }: { on: boolean; dim?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200",
        on ? "bg-holo-cyan" : "bg-ink/20",
        dim && "opacity-40"
      )}
    >
      <span
        className={cn(
          "absolute left-[3px] top-[3px] h-[26px] w-[26px] rounded-full bg-ink transition-transform duration-200 ease-out-soft motion-reduce:transition-none",
          on && "translate-x-5"
        )}
      />
    </span>
  );
}

/** PRO-märket som står i reglagets ställe på en låst rad. */
export function SheetV2ProMark({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-md bg-ink px-1.5 py-0.5 text-[10px] font-extrabold leading-[1.2] tracking-[0.04em] text-surface">
      {children}
    </span>
  );
}

/**
 * En rad med rubrik, en grå rad under och något till höger (reglage eller PRO-märke).
 * `checked` satt = raden är ett reglage (`role="switch"`); utelämnad = en vanlig knapp.
 */
export function SheetV2Row({
  label,
  sub,
  trailing,
  onClick,
  checked,
  disabled = false,
}: {
  label: string;
  sub: string;
  trailing: ReactNode;
  onClick: () => void;
  checked?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? undefined : "switch"}
      aria-checked={checked}
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-[68px] w-full items-center gap-3.5 border-b border-ink/[0.08] py-2.5 text-left"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="text-base font-semibold leading-[1.25] text-ink">{label}</span>
        <span className="text-[13px] leading-[1.35] text-ink-muted">{sub}</span>
      </span>
      {trailing}
    </button>
  );
}

/** Vald bricka = turkos text, kant och svag fyllning; annars glas. */
export function sheetV2Pick(on: boolean): string {
  return on ? "border-holo-cyan/50 bg-holo-cyan/10 text-holo-cyan" : "border-ink/10 bg-ink/[0.06] text-ink";
}

/** Liten rund bricka (40 px): procentval, orsaker. */
export function SheetV2Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-10 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold tabular-nums transition-colors duration-150",
        sheetV2Pick(on)
      )}
    >
      {children}
    </button>
  );
}

/** Arkets vita huvudknapp. Avstängd = tydligt nedtonad. */
export function SheetV2Primary({
  children,
  onClick,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-[52px] w-full rounded-full bg-ink text-base font-semibold text-surface transition-opacity duration-200 active:opacity-90 disabled:opacity-[0.35]"
    >
      {children}
    </button>
  );
}
