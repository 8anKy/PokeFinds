import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { formatPercent } from "@/lib/format";
import { IconTrendingDown, IconTrendingUp } from "@/components/ui/icons";

export interface PriceChangeProps {
  percent: number;
  className?: string;
  /** Dölj upp/ner-pilen (tecknet +/− bär ändå riktningen). Default: visa pil. */
  hideIcon?: boolean;
  /**
   * Nya utseendets färger (Utforskas kort, ägarbeslut 2026-11-27): upp = appens turkos,
   * ned och oförändrat = grått. En accent i rutnätet i stället för grönt/rött.
   */
  accent?: boolean;
}

/** Visar prisförändring med pil och färg: grön upp, röd ner, neutral nära noll. */
export function PriceChange({ percent, className, hideIcon = false, accent = false }: PriceChangeProps) {
  const t = useTranslations("Common");
  const isFlat = Math.abs(percent) < 0.05;
  const isUp = percent > 0;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium tabular-nums",
        isFlat || (accent && !isUp) ? "text-ink-muted" : accent ? "text-holo-cyan" : isUp ? "text-rise" : "text-fall",
        className
      )}
      title={isFlat ? t("priceFlat") : isUp ? t("priceUp") : t("priceDown")}
    >
      {!isFlat &&
        !hideIcon &&
        (isUp ? (
          <IconTrendingUp size={14} className="shrink-0" />
        ) : (
          <IconTrendingDown size={14} className="shrink-0" />
        ))}
      {formatPercent(percent)}
    </span>
  );
}
