"use client";

/**
 * UTFORSKAS ARK I NYA UTSEENDET (ägarens godkända skiss 2026-11-27, byggt 2026-12-01;
 * work/app-redesign-canvas/tpl/p.sheets.html — "UTFORSKA: KORTSPEL", "SORTERA OCH
 * FILTRERA", "HÅLL IN KLOCKAN").
 *
 * Skalet är appens: telefonen får det gemensamma bottenarket (`ui/bottom-sheet.tsx` —
 * handtag, svep nedåt, tangentbordslyft, lager) i samma form som kortvyns "Bevaka"
 * (`sheet-v2-parts.tsx`); bred skärm (lg) får panelen till höger under sidhuvudet
 * (`product-detail-sheet.tsx`, samma som kortvyn och Samlingen). Härifrån kommer bara
 * det arken delar: rubriken som står kvar när listan rullar, raderna och den vita knappen.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { cn } from "@/lib/utils";
import { IconCheck, IconChevronRight, IconX } from "@/components/ui/icons";
import { ProductDetailSheet } from "@/components/features/product-detail-sheet";
import {
  SHEET_V2_PANEL,
  SheetV2Backdrop,
  SheetV2Heading,
} from "@/components/features/sheet-v2-parts";

/**
 * Bred skärm (lg)? Läses SYNKRONT ur fönstret — ett ark som monteras först när det öppnas
 * (klockans ark, ett per produktkort) ritas direkt i rätt form, utan en bildruta som
 * bottenark först. Servern och hydreringen svarar "telefon"; arken är stängda då.
 */
const WIDE = "(min-width: 1024px)";
function subscribeWide(onChange: () => void): () => void {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const wideNow = (): boolean => window.matchMedia(WIDE).matches;
const wideOnServer = (): boolean => false;

export interface ExploreSheetProps {
  open: boolean;
  title: string;
  /** Liten grå rad över rubriken (varans namn). */
  kicker?: string | null;
  closeLabel: string;
  onClose: () => void;
  /** Textknapp till höger om rubriken ("Rensa"). */
  action?: { label: string; onClick: () => void };
  /** Huvudknappen: fast fot i telefonen, fäst i panelens nederkant på bred skärm. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Arkets yta under det som står kvar när listan rullar (rubriken, foten på bred skärm):
 * svart + samma ljusa slöja som `SheetV2Backdrop` — alltså arkets egen färg, ogenomskinlig.
 */
function SheetSurface() {
  return <span aria-hidden className="absolute inset-0 bg-surface after:absolute after:inset-0 after:bg-ink/[0.07] after:content-['']" />;
}

export function ExploreSheet({
  open,
  title,
  kicker,
  closeLabel,
  onClose,
  action,
  footer,
  children,
}: ExploreSheetProps) {
  const isWide = useSyncExternalStore(subscribeWide, wideNow, wideOnServer);

  const heading = (
    <div className="relative flex items-end justify-between gap-3 pb-2">
      <SheetV2Heading kicker={kicker} title={title} className="min-w-0 flex-1" />
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="-mr-1 h-9 shrink-0 px-1 text-[15px] font-semibold text-ink-muted transition-colors hover:text-ink"
        >
          {action.label}
        </button>
      )}
    </div>
  );

  // BRED SKÄRM: panelen till höger. Rubriken ritas här (inte av panelen) så att den står
  // kvar när en lång lista rullar; panelens kryss ligger ovanför den (48 px luft överst).
  if (isWide) {
    return (
      <ProductDetailSheet open={open} title={title} hideTitle closeLabel={closeLabel} onClose={onClose}>
        {/* Panelens rullyta har egen luft (48 px överst, 32 nederst) och det som står kvar mäts
            innanför den — därav de negativa lägena: ytan ska nå panelens kant. */}
        <div className="sticky -top-12 z-[2] -mx-5 -mt-12 px-5 pt-12">
          <SheetSurface />
          {heading}
        </div>
        {children}
        {footer && (
          <div className="sticky -bottom-8 z-[2] -mx-5 -mb-8 mt-4 px-5 pb-8 pt-3">
            <SheetSurface />
            <div className="relative">{footer}</div>
          </div>
        )}
      </ProductDetailSheet>
    );
  }

  return (
    <BottomSheet
      open={open}
      bare
      title={title}
      onClose={onClose}
      closeLabel={closeLabel}
      background={<SheetV2Backdrop />}
      panelClassName={SHEET_V2_PANEL}
      footer={footer ? <div className="px-0.5">{footer}</div> : undefined}
    >
      <div className={cn("px-0.5 text-ink", !footer && "pb-[max(1.875rem,env(safe-area-inset-bottom))]")}>
        {/* Rubriken står kvar när listan rullar (setarket är långt och "Rensa" ska gå att nå). */}
        <div className="sticky top-0 z-[2] -mx-5 px-5">
          <SheetSurface />
          {heading}
        </div>
        {children}
      </div>
    </BottomSheet>
  );
}

/** Liten grå etikett över en grupp rader ("Filter", "Sortera efter"). */
export function ExploreSheetLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-[13px] leading-[1.3] text-ink-muted", className)}>{children}</p>;
}

/** En rad man väljer: text till vänster, turkos bock när den är vald. */
export function ExploreSheetOption({
  selected,
  onClick,
  children,
  tall = false,
  role = "menuitemradio",
  label,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  /** Högre rad (kortspelens logotyper). */
  tall?: boolean;
  role?: "menuitemradio" | "option";
  /** Skärmläsarnamn när raden bara bär en bild. */
  label?: string;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === "menuitemradio" ? selected : undefined}
      aria-selected={role === "option" ? selected : undefined}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-between gap-3 border-b border-ink/[0.08] text-left text-base font-semibold text-ink",
        tall ? "h-[72px]" : "min-h-[52px] py-2"
      )}
    >
      <span className="min-w-0 flex-1">{children}</span>
      <IconCheck
        size={22}
        strokeWidth={2.2}
        aria-hidden
        className={cn("shrink-0 text-holo-cyan transition-opacity", selected ? "opacity-100" : "opacity-0")}
      />
    </button>
  );
}

/** En rad som leder vidare till ett eget ark (Pris ›) eller stänger av ett filter (✕). */
export function ExploreSheetNavRow({
  label,
  value,
  active = false,
  onClick,
  clear = false,
}: {
  label: string;
  value?: string | null;
  /** Värdet är ett valt filter (turkos), inte ett utgångsläge. */
  active?: boolean;
  onClick: () => void;
  clear?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-14 w-full items-center justify-between gap-3 border-b border-ink/[0.08] text-left"
    >
      <span className="min-w-0 flex-1 truncate text-base font-semibold text-ink">{label}</span>
      {value && (
        <span className={cn("shrink-0 text-[15px] tabular-nums", active ? "text-holo-cyan" : "text-ink-muted")}>
          {value}
        </span>
      )}
      {clear ? (
        <IconX size={18} aria-hidden className="shrink-0 text-ink-muted" />
      ) : (
        <IconChevronRight size={18} aria-hidden className="shrink-0 text-ink-muted" />
      )}
    </button>
  );
}
