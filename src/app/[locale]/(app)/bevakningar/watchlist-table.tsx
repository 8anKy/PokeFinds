"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ApiError, apiFetch } from "@/lib/client-api";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { FREE_RESTOCK_ALERT_DELAY_MINUTES, FREE_RESTOCK_ALERT_LIMIT_CODE } from "@/lib/free-restock-alert";
import { priceAlertsPausedClient } from "@/lib/price-alerts-pause";
import { setSetWatched } from "@/lib/watched-sets";
import { parseKronorToOre } from "@/lib/purchase-price";
import { useToast } from "@/components/ui/toast";
import { SafeImage } from "@/components/ui/safe-image";
import { IconCards, IconChevronRight, IconPackage } from "@/components/ui/icons";

export interface WatchlistRow {
  id: string;
  targetPrice: number | null; // öre
  restockAlert: boolean;
  priceAlert: boolean;
  isPaused: boolean;
  /** ISO. Gratiskontots ena larm = det äldsta med restock på (free-restock-alert.ts). */
  createdAt: string;
  product: {
    id: string;
    title: string;
    slug: string;
    imageUrl: string | null;
    category: string;
    lowestPrice: number | null; // öre
    setName: string | null;
    /** Butiker med en köpbar offer (i lager, direktlänk, > 0 kr). */
    inStockCount: number;
  };
  /** Lägsta KÖPBARA offer (samma urval som produktsidans rubrik) — "Köp hos …". */
  buy: { offerId: string; retailerName: string; price: number; url: string } | null;
  /** Lägsta dagsnotering senaste 30 dygnen (öre), för prislarmets ledtext. */
  low30: number | null;
}

export interface WatchedSetRow {
  setId: string;
  name: string;
  series: string;
  logoUrl: string | null;
  sealedCount: number;
  inStockCount: number;
  isPaused: boolean;
}

/**
 * BEVAKNINGAR SOM STORA KORT (designpasset 2026-10-25, ägarbeslut): varje bevakning
 * bär sina egna knappar — Restock, Prislarm, Pausa — så inget göms i ett ark. EN
 * accentfärg för allt som är påslaget, pausat är vitt, och bara priset (ingen procent).
 * I lager först, slut sen, pausat sist — ordningen sätts när sidan laddas och står
 * sedan still, annars hoppar kortet man just tryckt på iväg.
 *
 * Gratiskontot: ETT restock-larm (det äldsta med restock på) levereras 4 min efter Pro;
 * övriga visar ett lås och leder till paywall-arket — samma dom som `restockWatchersFor`.
 */
export function WatchlistTable({
  initialItems,
  initialSets,
  isPro,
  restockPaused,
  missed = 0,
}: {
  initialItems: WatchlistRow[];
  initialSets: WatchedSetRow[];
  isPro: boolean;
  /** Restock-larmen avstängda → reglaget låses och visas som pausat. */
  restockPaused: boolean;
  /** Gratiskontots missade påfyllningar senaste veckan (services/missed-restocks.ts). */
  missed?: number;
}) {
  const t = useTranslations("Watchlist");
  const router = useRouter();
  const [tab, setTab] = useState<"products" | "sets">(
    initialItems.length === 0 && initialSets.length > 0 ? "sets" : "products"
  );

  return (
    <div>
      {/* Ordflikar med tunt turkos streck under den valda (som Samlingen), antalet till höger. */}
      <div className="flex items-center justify-between border-b border-surface-border">
        <div role="tablist" aria-label={t("tabsAria")} className="flex gap-[18px]">
          {(["products", "sets"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cn("h-11 text-base font-semibold", tab === k ? "text-ink" : "text-ink-muted")}
            >
              <span className={cn("border-b-2 pb-1.5", tab === k ? "border-holo-cyan" : "border-transparent")}>
                {k === "products" ? t("tabProducts") : t("tabSets")}
              </span>
            </button>
          ))}
        </div>
        <span className="text-[13px] tabular-nums text-ink-muted">
          {tab === "products"
            ? t("countProducts", { count: initialItems.length })
            : t("countSets", { count: initialSets.length })}
        </span>
      </div>

      {/* Gratiskontot: EN rad om vad Pro ger, överst — inte ett lås per kort. Har något
          bevakat fyllts på senaste veckan står det i stället (det ärligaste Pro-argumentet). */}
      {!isPro && !restockPaused && (
        <button
          type="button"
          onClick={() =>
            openPaywallOrNavigate(router, { source: missed > 0 ? "missed-restocks" : "free-restock-limit" })
          }
          className="flex min-h-16 w-full items-center gap-2.5 border-b border-surface-border py-2 text-left"
        >
          <span className="shrink-0 rounded-md bg-[#fafafa] px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.04em] text-[#0a0a0b]">
            PRO
          </span>
          <span className="min-w-0 flex-1 text-sm leading-[1.35] text-[#d4d4d8]">
            {missed > 0
              ? t.rich("missedRestocks", {
                  count: missed,
                  link: (c) => <span className="font-semibold text-ink">{c}</span>,
                })
              : t("lockNote")}
          </span>
          <IconChevronRight size={18} className="shrink-0 text-ink-muted" />
        </button>
      )}

      <div className="mt-3.5">
        {tab === "products" ? (
          <ProductCards initialItems={initialItems} isPro={isPro} restockPaused={restockPaused} />
        ) : (
          <SetCards initialSets={initialSets} restockPaused={restockPaused} />
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────── produkter ─────────────────────────── */

function rank(item: WatchlistRow): number {
  if (item.isPaused) return 2;
  return item.product.inStockCount > 0 ? 0 : 1;
}

function ProductCards({
  initialItems,
  isPro,
  restockPaused,
}: {
  initialItems: WatchlistRow[];
  isPro: boolean;
  restockPaused: boolean;
}) {
  const t = useTranslations("Watchlist");
  const tPause = useTranslations("RestockPause");
  // ⛔ LÄSES HÄR, INTE SOM PROP — flaggan finns redan i bundlen via speglingen i next.config.mjs.
  const pricePaused = priceAlertsPausedClient();
  const { toast } = useToast();
  const router = useRouter();
  // Ordningen sätts EN gång (se filhuvudet); listan ändrar sedan bara innehåll.
  const [items, setItems] = useState(() =>
    [...initialItems].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt))
  );
  const [removed, setRemoved] = useState<Record<string, WatchlistRow>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  async function patchItem(id: string, body: Record<string, unknown>, successTitle?: string) {
    setBusyId(id);
    try {
      const updated = await apiFetch<WatchlistRow & { restockAlertDenied?: boolean }>(`/api/watchlist/${id}`, {
        method: "PATCH",
        body,
      });
      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? {
                ...it,
                targetPrice: updated.targetPrice ?? null,
                restockAlert: updated.restockAlert,
                priceAlert: updated.priceAlert,
                isPaused: updated.isPaused,
              }
            : it
        )
      );
      // Sparat, men gratiskontots enda larm sitter på en annan bevakning — larmet
      // startar med Pro. Paywall-arket, inte ett fel.
      if (updated.restockAlertDenied) {
        openPaywallOrNavigate(router, { source: "free-restock-limit" });
        return;
      }
      if (successTitle) toast({ title: successTitle, variant: "success" });
    } catch (e) {
      if (e instanceof ApiError && e.code === FREE_RESTOCK_ALERT_LIMIT_CODE) {
        openPaywallOrNavigate(router, { source: "free-restock-limit" });
        return;
      }
      toast({ title: t("updateFail"), description: e instanceof Error ? e.message : undefined, variant: "error" });
    } finally {
      setBusyId(null);
    }
  }

  /**
   * ETT TRYCK TAR BORT (ägarbeslut 2026-09-07). Kortet blir en streckad rad med Ångra
   * på SAMMA plats — inte bara i en toast som försvinner.
   */
  async function removeWatch(item: WatchlistRow) {
    setRemoved((r) => ({ ...r, [item.id]: item }));
    try {
      await apiFetch(`/api/watchlist/${item.id}`, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      setRemoved((r) => {
        const { [item.id]: _gone, ...rest } = r;
        return rest;
      });
      toast({ title: t("removeFail"), description: e instanceof Error ? e.message : undefined, variant: "error" });
    }
  }

  async function undoRemove(item: WatchlistRow) {
    try {
      const restored = await apiFetch<{ id: string }>("/api/watchlist", {
        method: "POST",
        body: {
          productId: item.product.id,
          ...(item.targetPrice != null ? { targetPrice: item.targetPrice } : {}),
          restockAlert: item.restockAlert,
          priceAlert: item.priceAlert,
        },
      });
      // Pausläget finns inte i POST-schemat — utan den här raden vaknar en pausad
      // bevakning till liv av ett ångra.
      if (item.isPaused) {
        await apiFetch(`/api/watchlist/${restored.id}`, { method: "PATCH", body: { isPaused: true } });
      }
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...item, id: restored.id } : it)));
      setRemoved((r) => {
        const { [item.id]: _gone, ...rest } = r;
        return rest;
      });
      router.refresh();
    } catch (e) {
      toast({ title: t("restoreFail"), description: e instanceof Error ? e.message : undefined, variant: "error" });
    }
  }

  // Gratiskontot: bara den ÄLDSTA med restock på larmar (samma dom som restockWatchersFor).
  const freeActiveId = isPro
    ? null
    : (items
        .filter((it) => it.restockAlert && !it.isPaused && !removed[it.id])
        .reduce<WatchlistRow | null>((a, b) => (!a || b.createdAt < a.createdAt ? b : a), null)?.id ?? null);

  if (items.length === 0) return <p className="py-10 text-center text-sm text-ink-muted">{t("emptyProducts")}</p>;

  return (
    <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
      {items.map((item) => {
        const gone = removed[item.id];
        if (gone) {
          return (
            <div
              key={item.id}
              className="flex h-14 min-w-0 items-center justify-between rounded-[20px] border border-dashed border-surface-border px-[18px]"
            >
              <span className="min-w-0 truncate text-[15px] text-ink-faint">{t("removedInline", { name: item.product.title })}</span>
              <button type="button" onClick={() => void undoRemove(gone)} className="h-11 shrink-0 pl-3 text-base font-bold text-holo-cyan">
                {t("undo")}
              </button>
            </div>
          );
        }
        const paused = item.isPaused;
        const busy = busyId === item.id;
        const restockLocked = !isPro && freeActiveId !== null && item.id !== freeActiveId;
        const isFreeActive = !isPro && item.id === freeActiveId;
        const restockOn = item.restockAlert && !restockLocked && !restockPaused && !paused;
        const priceOn = isPro && item.priceAlert && !pricePaused;
        const canBuy = !!item.buy && !paused;
        const inStock = item.product.inStockCount > 0;
        const status = paused
          ? t("statusPaused")
          : inStock
            ? t("statusInStock", { count: item.product.inStockCount })
            : t("statusSoldOut");
        const onOff = (on: boolean) => (on ? t("toggleOn") : t("toggleOff"));

        return (
          <article key={item.id} className="flex min-w-0 flex-col rounded-[20px] border border-[#26262b] p-3.5">
            <div className="flex items-start gap-1">
              <Link
                href={`/produkter/${item.product.slug}`}
                prefetch={false}
                className={cn("flex min-w-0 flex-1 items-center gap-3 text-ink transition-opacity", paused && "opacity-50")}
              >
                <span className="flex h-16 w-16 shrink-0 items-center justify-center">
                  <SafeImage
                    src={item.product.imageUrl}
                    alt=""
                    className="max-h-16 max-w-16 object-contain"
                    fallback={
                      <span className="grid h-16 w-16 place-items-center rounded-md bg-surface-overlay text-ink-faint">
                        {item.product.category === "SINGLE_CARD" ? <IconCards size={20} /> : <IconPackage size={20} />}
                      </span>
                    }
                  />
                </span>
                <span className="flex min-w-0 flex-col gap-[5px]">
                  <span className="line-clamp-2 break-words text-[15px] font-semibold leading-[1.3]">{item.product.title}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[#d4d4d8]">
                    <span
                      aria-hidden
                      className={cn("h-[7px] w-[7px] shrink-0 rounded-full", !paused && inStock ? "bg-holo-cyan" : "bg-ink-faint")}
                    />
                    <span className="truncate">{status}</span>
                  </span>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => void removeWatch(item)}
                aria-label={t("stopWatching")}
                className="-mr-2.5 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted transition-colors hover:text-ink"
              >
                <TrashGlyph />
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2.5">
              <span
                data-price
                className={cn("text-[26px] font-bold tracking-[-0.02em] tabular-nums text-ink", paused && "opacity-50")}
              >
                {formatPrice(item.product.lowestPrice)}
              </span>
              {canBuy && item.buy && (
                <BuyButton slug={item.product.slug} offer={item.buy} label={t("buyAt", { store: item.buy.retailerName })} />
              )}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <ToggleButton
                on={restockOn}
                disabled={busy || paused || restockPaused}
                locked={restockLocked}
                onClick={() => {
                  if (restockLocked) {
                    openPaywallOrNavigate(router, { source: "free-restock-limit" });
                    return;
                  }
                  void patchItem(item.id, { restockAlert: !item.restockAlert }, !item.restockAlert ? t("restockOn") : t("restockOff"));
                }}
                label={t("restockLocked")}
                sub={
                  restockPaused
                    ? tPause("tag")
                    : restockLocked
                      ? t("proSub")
                      : paused
                        ? t("togglePaused")
                        : isFreeActive && item.restockAlert
                          ? t("freeDelaySub", { minutes: FREE_RESTOCK_ALERT_DELAY_MINUTES })
                          : onOff(item.restockAlert)
                }
              />
              <ToggleButton
                on={priceOn && !paused}
                disabled={busy || paused || pricePaused}
                locked={!isPro}
                onClick={() => {
                  if (!isPro) {
                    openPaywallOrNavigate(router, { source: "watchlist-price" });
                    return;
                  }
                  void patchItem(item.id, { priceAlert: !item.priceAlert }, !item.priceAlert ? t("priceOn") : t("priceOff"));
                }}
                label={t("priceLocked")}
                sub={pricePaused ? tPause("tag") : !isPro ? t("proSub") : paused ? t("togglePaused") : onOff(item.priceAlert)}
              />
              <ToggleButton
                on={false}
                disabled={busy}
                onClick={() => void patchItem(item.id, { isPaused: !paused }, paused ? t("resumed") : t("pausedToast"))}
                label={paused ? t("resume") : t("pause")}
              />
            </div>

            {priceOn && !paused && (
              <TargetField item={item} onSave={(ore) => void patchItem(item.id, { targetPrice: ore }, t("targetSaved"))} />
            )}
          </article>
        );
      })}
    </div>
  );
}

function BuyButton({
  slug,
  offer,
  label,
}: {
  slug: string;
  offer: NonNullable<WatchlistRow["buy"]>;
  label: string;
}) {
  // Samma väg som produktsidans butikslista: klicket registreras och vi får butikens
  // (eventuellt affiliate-) URL tillbaka. Fliken öppnas SYNKRONT i klicket — mobila
  // webbläsare blockerar window.open efter en await.
  async function open() {
    const win = window.open("about:blank", "_blank");
    if (win) win.opener = null;
    let url = offer.url;
    try {
      const res = await fetch(`/api/products/${slug}/click`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offerId: offer.offerId }),
      });
      const data: { url?: string } = await res.json().catch(() => ({}));
      url = data.url ?? offer.url;
    } catch {
      /* butikens egen länk duger */
    }
    if (win) win.location.href = url;
    else window.location.href = url;
  }
  return (
    <button
      type="button"
      onClick={() => void open()}
      className="flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.08] pl-4 pr-3.5 text-sm font-semibold text-ink active:bg-white/[0.14]"
    >
      <span className="min-w-0 truncate">{label}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="M8 16 16 8M9 8h7v7" />
      </svg>
    </button>
  );
}

function TargetField({ item, onSave }: { item: WatchlistRow; onSave: (ore: number | null) => void }) {
  const t = useTranslations("Watchlist");
  const initial = item.targetPrice != null ? String(Math.round(item.targetPrice / 100)) : "";
  const [text, setText] = useState(initial);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === initial) return;
    if (!trimmed) return onSave(null);
    const parsed = parseKronorToOre(trimmed);
    if (parsed.kind === "ok") onSave(parsed.ore);
    else setText(initial);
  };
  return (
    <div className="mt-3 flex items-center justify-between gap-3">
      <label htmlFor={`larm-${item.id}`} className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-semibold text-ink">{t("alertBelow")}</span>
        <span className="truncate text-xs text-ink-muted">
          {item.low30 != null ? t("low30", { price: formatPrice(item.low30) }) : t("targetEmptyHint")}
        </span>
      </label>
      <input
        id={`larm-${item.id}`}
        type="text"
        inputMode="numeric"
        enterKeyHint="done"
        aria-label={t("targetAria")}
        value={text}
        placeholder="– kr"
        onChange={(e) => setText(e.target.value.replace(/[^\d\s,.]/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="h-11 w-28 shrink-0 rounded-[14px] border border-white/[0.12] bg-[rgba(30,30,34,0.72)] px-3.5 text-right text-base font-semibold tabular-nums text-ink outline-none placeholder:text-ink-faint"
      />
    </div>
  );
}

/* ───────────────────────────── set ───────────────────────────── */

function SetCards({ initialSets, restockPaused }: { initialSets: WatchedSetRow[]; restockPaused: boolean }) {
  const t = useTranslations("Watchlist");
  const tw = useTranslations("Watch");
  const { toast } = useToast();
  const [sets, setSets] = useState(initialSets);
  const [removed, setRemoved] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function togglePause(s: WatchedSetRow) {
    setBusy(s.setId);
    try {
      const res = await fetch(`/api/set-watch/${encodeURIComponent(s.setId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPaused: !s.isPaused }),
      });
      if (!res.ok) throw new Error("pause");
      setSets((prev) => prev.map((x) => (x.setId === s.setId ? { ...x, isPaused: !s.isPaused } : x)));
      toast({ title: s.isPaused ? t("resumed") : t("pausedToast"), variant: "success" });
    } catch {
      toast({ title: tw("failed"), variant: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function remove(s: WatchedSetRow) {
    setRemoved((r) => ({ ...r, [s.setId]: true }));
    try {
      const res = await fetch(`/api/set-watch/${encodeURIComponent(s.setId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("remove");
      setSetWatched(s.setId, false);
    } catch {
      setRemoved((r) => ({ ...r, [s.setId]: false }));
      toast({ title: tw("failed"), variant: "error" });
    }
  }

  async function undo(s: WatchedSetRow) {
    try {
      const res = await fetch(`/api/set-watch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setId: s.setId }),
      });
      if (!res.ok) throw new Error("undo");
      if (s.isPaused) {
        await fetch(`/api/set-watch/${encodeURIComponent(s.setId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isPaused: true }),
        });
      }
      setSetWatched(s.setId, true);
      setRemoved((r) => ({ ...r, [s.setId]: false }));
    } catch {
      toast({ title: t("restoreFail"), variant: "error" });
    }
  }

  if (sets.length === 0) return <p className="py-10 text-center text-sm text-ink-muted">{t("setsEmpty")}</p>;

  return (
    <div>
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
        {sets.map((s) => {
          if (removed[s.setId]) {
            return (
              <div
                key={s.setId}
                className="flex h-14 min-w-0 items-center justify-between rounded-[20px] border border-dashed border-surface-border px-[18px]"
              >
                <span className="min-w-0 truncate text-[15px] text-ink-faint">{t("removedInline", { name: s.name })}</span>
                <button type="button" onClick={() => void undo(s)} className="h-11 shrink-0 pl-3 text-base font-bold text-holo-cyan">
                  {t("undo")}
                </button>
              </div>
            );
          }
          const inStock = !s.isPaused && s.inStockCount > 0;
          const status = s.isPaused
            ? t("statusPaused")
            : restockPaused
              ? t("setStatus", { count: s.sealedCount })
              : `${t("setStatus", { count: s.sealedCount })}${s.inStockCount > 0 ? t("setInStock", { count: s.inStockCount }) : ""}`;
          return (
            <article key={s.setId} className="flex min-w-0 flex-col rounded-[20px] border border-[#26262b] p-3.5">
              <div className="flex items-start gap-1">
                <Link
                  href={`/sets/${s.setId}`}
                  className={cn("flex min-w-0 flex-1 items-center gap-3.5 text-ink transition-opacity", s.isPaused && "opacity-50")}
                >
                  <span className="flex h-[46px] w-[84px] shrink-0 items-center justify-center">
                    <SafeImage
                      src={s.logoUrl}
                      alt=""
                      className="max-h-[46px] max-w-[84px] object-contain"
                      fallback={<IconCards size={22} className="text-ink-faint" />}
                    />
                  </span>
                  <span className="flex min-w-0 flex-col gap-[3px]">
                    <span className="line-clamp-2 break-words text-base font-semibold">{s.name}</span>
                    <span className="truncate text-[13px] text-ink-muted">{s.series}</span>
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => void remove(s)}
                  aria-label={t("stopWatchingSet")}
                  className="-mr-2.5 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted transition-colors hover:text-ink"
                >
                  <TrashGlyph />
                </button>
              </div>
              <div className="mt-3 flex min-w-0 items-center gap-1.5 text-sm text-[#d4d4d8]">
                <span aria-hidden className={cn("h-[7px] w-[7px] shrink-0 rounded-full", inStock ? "bg-holo-cyan" : "bg-ink-faint")} />
                <span className="truncate">{status}</span>
              </div>
              <div className="mt-3.5 grid grid-cols-2 gap-2">
                <Link
                  href={`/sets/${s.setId}`}
                  className="flex h-[52px] items-center justify-center rounded-full border border-white/[0.12] bg-[rgba(30,30,34,0.72)] text-[15px] font-semibold text-ink"
                >
                  {t("viewSet")}
                </Link>
                <button
                  type="button"
                  disabled={busy === s.setId}
                  onClick={() => void togglePause(s)}
                  className="flex h-[52px] items-center justify-center rounded-full border border-white/[0.12] bg-[rgba(30,30,34,0.72)] text-[15px] font-semibold text-ink"
                >
                  {s.isPaused ? t("resume") : t("pause")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="mt-[18px] text-[13px] leading-[1.45] text-ink-muted">{t("setsHint")}</p>
    </div>
  );
}

/* ──────────────────────────── knappar ──────────────────────────── */

/**
 * Reglaget (58 px glasruta): namnet + läget under. PÅ = turkos kant och turkos läge
 * (sidans enda accent), allt annat vitt/grått. Ett låst reglage går att trycka på —
 * det leder till paywall-arket.
 */
function ToggleButton({
  on,
  onClick,
  label,
  sub,
  disabled,
  locked = false,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  sub?: string;
  disabled?: boolean;
  locked?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled && !locked}
      onClick={onClick}
      className={cn(
        "flex h-[58px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[18px] border bg-[rgba(30,30,34,0.72)] px-1 transition-colors disabled:cursor-default",
        on ? "border-holo-cyan/60" : "border-white/10"
      )}
    >
      <span className="max-w-full truncate text-sm font-semibold text-ink">{label}</span>
      {sub && <span className={cn("max-w-full truncate text-xs", on ? "text-holo-cyan" : "text-ink-muted")}>{sub}</span>}
    </button>
  );
}

function TrashGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
    </svg>
  );
}
