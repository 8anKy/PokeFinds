"use client";

/**
 * SÖK KORTET I NYA SKANNERN — prototypens sökark (ägaren 2026-11-28: sökningen från granskningen öppnade
 * den GAMLA designen). Samma ark som resten av nya skannern (`V2Sheet`): rubrik, sökfält som en pill,
 * träffarna som rader (bild · namn · nummer och set · pris). Ett tryck på en rad väljer kortet.
 *
 * Sökningen är samma anrop som det gamla arket (`/api/scanner/search`), en rad per TRYCKNING.
 * ⛔ Arket är HÖGT (fältet ska ligga över tangentbordet — appen kör `Keyboard resize:none`, så skärmen
 * krymper inte) och listan får tangentbordets höjd som bottenluft.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { scanPrice } from "@/components/features/scanner-v2";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";
import type { CardSearchCandidate } from "@/components/features/card-search";

const SEARCH_DEBOUNCE_MS = 350;

export function ScanSearchV2<C extends CardSearchCandidate>(props: {
  open: boolean;
  /** Frågan fältet börjar med (träffens eller första kandidatens namn). Läses när arket öppnas. */
  initialQuery: string;
  onPick: (c: C) => void;
  onClose: () => void;
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
}) {
  const t = useTranslations("Scanner");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<C[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const fetcher = props.fetcher ?? fetch;
  const inputRef = useRef<HTMLInputElement>(null);
  const kb = useKeyboardInset(props.open);

  // Nytt kort ⇒ ny fråga.
  const { open, initialQuery } = props;
  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setResults(null);
  }, [open, initialQuery]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setResults(null);
      setState("idle");
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setState("loading");
      fetcher(`/api/scanner/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: { candidates?: C[] }) => {
          setResults(d.candidates ?? []);
          setState("idle");
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setState("error");
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetcher är en stabil modulfunktion
  }, [query, open]);

  // En rad per TRYCKNING — reverse holo ska gå att välja.
  const rows = useMemo(
    () =>
      (results ?? []).flatMap((c) =>
        c.variants && c.variants.length > 1
          ? c.variants.map((v) => ({ ...c, productId: v.productId, variantLabel: v.label, slug: v.slug, estimatedValue: v.estimatedValue }))
          : [c]
      ),
    [results]
  );

  return (
    <V2Sheet open={open} title={t("v2SearchCard")} closeLabel={t("close")} onClose={props.onClose} tall>
      <p className="-mt-2 text-sm text-ink-muted">{t("v2SearchSub")}</p>
      <label className="mt-4 flex h-12 items-center gap-2.5 rounded-3xl border border-white/[0.12] bg-[rgba(40,40,45,0.9)] px-4">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a1a1aa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchCardPlaceholder")}
          aria-label={t("v2SearchCard")}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      <div
        className="mt-[18px]"
        style={{ paddingBottom: kb > 0 ? kb : undefined }}
        onTouchMove={() => {
          // Drar man i listan vill man se korten, inte skriva.
          if (document.activeElement === inputRef.current) inputRef.current?.blur();
        }}
      >
        {state === "error" ? (
          <p className="text-[13px] text-ink-muted">{t("searchCardError")}</p>
        ) : results == null ? (
          <p className="text-[13px] text-ink-muted">{state === "loading" ? t("identifying") : t("searchCardHint")}</p>
        ) : rows.length === 0 ? (
          <p className="text-[13px] text-ink-muted">{t("searchCardEmpty")}</p>
        ) : (
          <>
            <p className="text-[13px] text-ink-muted">{t("v2SearchHits", { count: rows.length })}</p>
            {rows.map((c) => (
              <button
                key={`${c.cardId}:${c.productId ?? ""}`}
                type="button"
                onClick={() => props.onPick(c)}
                className="flex h-[86px] w-full items-center gap-3 border-b border-[#232327] text-left"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={c.imageUrl ?? ""} alt="" className="h-16 w-[46px] shrink-0 rounded bg-[#1d1d21] object-cover" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-base font-semibold">{c.name}</span>
                  <span className="truncate text-[13px] text-ink-muted">
                    #{c.number} · {c.setName}
                    {c.variantLabel ? ` · ${c.variantLabel}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-base font-semibold tabular-nums">{c.estimatedValue != null ? scanPrice(c.estimatedValue) : "–"}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </V2Sheet>
  );
}
