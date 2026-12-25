import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { SOCIAL_CHANNELS } from "@/components/features/join-us-card";
import { IconChevronRight } from "@/components/ui/icons";
import { UnseenDot } from "@/components/ui/unseen-dot";
import type { UnseenSection } from "@/lib/unseen";
import { cn } from "@/lib/utils";

/**
 * MER = "M-E" FRÅN CANVASEN (ägarbeslut 2026-12-02, ersätter foliekortet): namnet som
 * rubrik, det man har KVAR som två glasrutor (skanningar, AI-gradering) med ett turkos
 * streck för det som är kvar, en vit knapp för gratiskontot, sedan EN platt lista med
 * nakna ikoner. Gästen och den inloggade delar alla byggstenar här.
 *
 * ⛔ Inga procent (ägarens regel): "21 kvar" + "av 30", strecket visar resten.
 * ⛔ EN accentfärg: turkos bara på strecket och på olästa-pricken.
 */

export const GLASS = "border border-white/10 bg-[rgba(30,30,34,0.72)]";

/** Ikonbanor ur canvasen (24-rutnät, streck 1.8). */
export const MER_ICONS = {
  bell: "M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6ZM10 19a2 2 0 0 0 4 0",
  mail: "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm0 1 8 6 8-6",
  medal: "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm-3-1-2 8 5-3 5 3-2-8",
  camera:
    "M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  news: "M4 5h13v14H6a2 2 0 0 1-2-2V5ZM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5",
  gift: "M3 8h18v4H3zM12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5",
  crown: "M3 7l4.5 4L12 5l4.5 6L21 7l-2 11H5L3 7Z",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15.5 8.5l-2 5-5 2 2-5 5-2Z",
  // Inställningar = reglage (ägaren 2026-12-02: den gamla läste som en sol).
  sliders: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4",
  // AI-gradering = en graderad slab (ägaren 2026-12-02, var en gnista).
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  slab: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM5 8h14M9 5h4M9 12h6v6H9Z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5M12 8h.01",
  chat: "M4 12a8 8 0 1 1 3.5 6.6L4 20l1.2-3.6A8 8 0 0 1 4 12Z",
  panel: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 9h18M8 13h8M8 16.5h5",
  cards: "M8 3h10a2 2 0 0 1 2 2v12M5 7h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z",
} as const;
export type MerIcon = keyof typeof MER_ICONS;

export function MerGlyph({ icon, size = 22, className }: { icon: MerIcon; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("shrink-0", className)}
    >
      <path d={MER_ICONS[icon]} />
    </svg>
  );
}

/** Litet versalmärke bredvid namnet: PRO vitt, GRATIS/GÄST grått. */
export function PlanChip({ label, pro }: { label: string; pro: boolean }) {
  return (
    <span
      className={cn(
        "rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase leading-none tracking-[0.04em]",
        pro ? "bg-[#fafafa] text-[#0a0a0b]" : "bg-white/[0.14] text-ink"
      )}
    >
      {label}
    </span>
  );
}

/** Sidans rubrik: avatar + namn + märke + en rad under. Länk för den inloggade. */
export function MerHead({
  href,
  avatar,
  name,
  chip,
  sub,
}: {
  href?: string;
  avatar: ReactNode;
  name: string;
  chip: ReactNode;
  sub: ReactNode;
}) {
  const inner = (
    <>
      {avatar}
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-display text-[28px] font-bold leading-tight tracking-[-0.03em] text-ink">
            {name}
          </span>
          {chip}
        </span>
        <span className="truncate text-[13px] text-ink-muted">{sub}</span>
      </span>
      {href && <IconChevronRight size={18} className="shrink-0 text-ink-faint" />}
    </>
  );
  return href ? (
    <Link href={href} className="flex w-full items-center gap-3.5 text-left">
      {inner}
    </Link>
  ) : (
    <div className="flex w-full items-center gap-3.5">{inner}</div>
  );
}

/** 60 px rund avatar: bilden om den finns, annars initialen på mörk turkos ton. */
export function MerAvatar({ name, url }: { name: string; url?: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className="h-[60px] w-[60px] shrink-0 rounded-full border border-holo-cyan/35 object-cover" />;
  }
  return (
    <span className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full border border-holo-cyan/35 bg-gradient-to-br from-[#1f3b37] to-[#17171a] text-2xl font-bold text-ink">
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function MerGuestAvatar() {
  return (
    <span className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.07] text-ink-muted">
      <MerGlyph icon="cards" size={26} />
    </span>
  );
}

export function MerLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("text-[13px] font-semibold text-ink-muted", className)}>{children}</div>;
}

export interface QuotaTileData {
  icon: MerIcon;
  name: string;
  /** Stora raden: ett tal, "∞" eller ett ord ("Logga in"). */
  big: string;
  /** Liten text efter talet ("kvar"). */
  unit?: string;
  /** Ordet i stället för ett tal ⇒ mindre och grått. */
  small?: boolean;
  /** Strecket: kvar av taket. Utelämnat ⇒ inget streck (obegränsat, kräver konto). */
  left?: number;
  total?: number;
  sub: string;
  href: string;
}

/** En glasruta: ikon + namn, det som är kvar stort, strecket, raden under. */
export function QuotaTile({ q }: { q: QuotaTileData }) {
  const hasBar = q.left != null && q.total != null && q.total > 0;
  const fill = hasBar ? Math.max(0, Math.min(100, Math.round((100 * q.left!) / q.total!))) : 0;
  return (
    <Link
      href={q.href}
      prefetch={false}
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-2.5 rounded-[20px] p-3.5 text-left transition-colors active:bg-white/[0.06]",
        GLASS
      )}
    >
      <span className="flex items-center gap-2 text-sm font-semibold text-[#d4d4d8]">
        <MerGlyph icon={q.icon} size={18} />
        {q.name}
      </span>
      <span className="flex min-h-[30px] items-baseline gap-[5px]">
        <span
          className={cn(
            "leading-[30px] tracking-[-0.03em] tabular-nums",
            q.small ? "text-[17px] font-semibold text-ink-muted" : "text-[30px] font-bold text-ink"
          )}
        >
          {q.big}
        </span>
        {q.unit && <span className="text-sm text-ink-muted">{q.unit}</span>}
      </span>
      {hasBar && (
        <span aria-hidden className="block h-1.5 overflow-hidden rounded-[3px] bg-white/10">
          <span className="block h-full rounded-[3px] bg-holo-cyan" style={{ width: `${fill}%` }} />
        </span>
      )}
      <span className="text-xs text-ink-muted">{q.sub}</span>
    </Link>
  );
}

export interface MerRowData {
  href: string;
  icon: MerIcon;
  label: string;
  sub?: string;
  /** Höger om raden: ett tal eller kort text. */
  value?: string;
  /** Turkos prick framför värdet (olästa meddelanden). */
  dot?: boolean;
  /** `data-tour`-mål för appens guidade tur (lib/app-tour.ts). */
  tour?: string;
  /** Turkos prick på ikonen när sektionen har något nytt sedan sist (lib/unseen.ts). */
  unseen?: UnseenSection;
  /** Höger om raden i stället för värde + pil (språkväljaren). */
  trailing?: ReactNode;
  /** Länk ut ur appen (mailto:, Discord) — vanlig <a>, ingen språkprefix. */
  external?: boolean;
  /** Utan ikon (dokumentrader på Om Scoutr). */
  noIcon?: boolean;
}

/** En rad i listan: naken ikon, etikett (+ rad under), värde, pil. Hårlinje under. */
/** `asDiv`: raden ritas utan egen länk (den ligger i en knapp som öppnar arket). */
export function MerRow({ row, asDiv = false }: { row: MerRowData; asDiv?: boolean }) {
  const body = (
    <>
      {!row.noIcon && (
        <span className="relative flex w-[26px] shrink-0 justify-center text-[#d4d4d8]">
          <MerGlyph icon={row.icon} />
          {row.unseen && <UnseenDot section={row.unseen} className="-right-0.5 -top-0.5" />}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-base font-semibold text-ink">{row.label}</span>
        {row.sub && <span className="truncate text-[13px] text-ink-muted">{row.sub}</span>}
      </span>
      {row.trailing ?? (
        <>
          {(row.value || row.dot) && (
            <span
              className={cn(
                "flex shrink-0 items-center gap-1.5 text-sm tabular-nums",
                row.dot ? "text-ink" : "text-ink-muted"
              )}
            >
              {row.dot && <span aria-hidden className="h-2 w-2 rounded-full bg-holo-cyan" />}
              {row.value}
            </span>
          )}
          <IconChevronRight size={18} className="shrink-0 text-ink-faint" />
        </>
      )}
    </>
  );
  const cls = cn(
    "flex w-full items-center gap-3.5 border-b border-surface-border text-left",
    row.sub ? "min-h-16" : "min-h-14"
  );
  if (row.trailing || asDiv) return <div className={cls}>{body}</div>;
  if (row.external) {
    const web = row.href.startsWith("http");
    return (
      <a
        href={row.href}
        {...(web ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        className={cn(cls, "transition-colors active:bg-white/[0.04]")}
      >
        {body}
      </a>
    );
  }
  return (
    <Link href={row.href} prefetch={row.noIcon ? false : undefined} data-tour={row.tour} className={cn(cls, "transition-colors active:bg-white/[0.04]")}>
      {body}
    </Link>
  );
}

/** "Följ Scoutr": tre glaspiller, externa länkar. */
export function FollowPills({ title }: { title: string }) {
  return (
    <section>
      <MerLabel className="mt-[26px]">{title}</MerLabel>
      <div className="mt-2 flex gap-2">
        {SOCIAL_CHANNELS.map((c) => (
          <a
            key={c.label}
            href={c.href}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "flex h-[46px] flex-1 items-center justify-center rounded-full text-[15px] font-semibold text-ink transition-colors active:bg-white/[0.08]",
              GLASS
            )}
          >
            {c.label}
          </a>
        ))}
      </div>
    </section>
  );
}

/** Vit huvudknapp (samma som skannerns och Samlingens). */
export const WHITE_BUTTON =
  "flex h-[50px] w-full items-center justify-center rounded-full bg-[#fafafa] text-[15px] font-semibold text-[#0a0a0b] active:opacity-90";
