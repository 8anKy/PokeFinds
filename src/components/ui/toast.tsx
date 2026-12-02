"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { IconAlertTriangle, IconCheck, IconInfo } from "@/components/ui/icons";

export type ToastVariant = "default" | "success" | "error";

export interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  /** En åtgärdsknapp i toasten ("Ångra"). Toasten lever längre när den finns. */
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends ToastOptions {
  id: number;
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const DISMISS_MS = 4000;
/** Med en åtgärd måste man hinna läsa OCH trycka. */
const DISMISS_WITH_ACTION_MS = 7000;

/**
 * KVITTENSEN I NYA UTSEENDET (ägaren 2026-12-02: "the pop ups when you add items to the watch or to
 * your portfolio need an update"): en rundad glasbricka mitt över menyraden — bock, text och högst
 * en åtgärd — i stället för ett kort med färgad kant och kryss. Ett tryck på brickan stänger den.
 * Högst två visas samtidigt: flera tryck i rad ska inte bygga en hög över sidan.
 */
const MAX_VISIBLE = 2;

const variantIcons: Record<ToastVariant, ReactNode> = {
  default: <IconInfo size={20} className="text-ink-muted" />,
  success: <IconCheck size={20} className="text-holo-cyan" />,
  error: <IconAlertTriangle size={20} className="text-fall" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const tCommon = useTranslations("Common");
  const idRef = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = ++idRef.current;
      setToasts((prev) => [...prev, { id, ...options }]);
      window.setTimeout(() => dismiss(id), options.action ? DISMISS_WITH_ACTION_MS : DISMISS_MS);
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        // Mitt över menyraden på telefon (+ safe-area); nere till höger på bred skärm.
        className="pointer-events-none fixed inset-x-2.5 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 lg:inset-x-auto lg:bottom-4 lg:right-4 lg:items-end"
      >
        {toasts.slice(-MAX_VISIBLE).map((t) => {
          const variant = t.variant ?? "default";
          return (
            <div
              key={t.id}
              role="status"
              onClick={() => dismiss(t.id)}
              className={cn(
                "pointer-events-auto flex w-fit max-w-full cursor-pointer items-center gap-2.5 rounded-[22px] border border-ink/15 bg-surface-overlay/95 py-2.5 pl-3.5 pr-4 shadow-lg shadow-black/60 backdrop-blur-lg motion-safe:animate-fade-in-up lg:max-w-sm",
                variant === "error" && "border-fall/50"
              )}
            >
              <span aria-hidden="true" className="shrink-0">
                {variantIcons[variant]}
              </span>
              {/* Åtgärdsknappen får ALDRIG radbryta (`Ångra` på två rader var vad ägaren såg
                  2026-09-07) — det är texten som krymper. */}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{t.title}</p>
                {t.description && <p className="mt-0.5 text-[13px] leading-snug text-ink-muted">{t.description}</p>}
              </div>
              {t.action && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    t.action?.onClick();
                    dismiss(t.id);
                  }}
                  className="ml-1 h-8 shrink-0 whitespace-nowrap rounded-full bg-ink/10 px-3 text-sm font-semibold text-ink transition-colors hover:bg-ink/20"
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" onClick={() => dismiss(t.id)} className="sr-only">
                {tCommon("closeNotification")}
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast måste användas inom <ToastProvider>");
  }
  return ctx;
}
