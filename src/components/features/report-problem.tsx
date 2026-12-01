"use client";

/**
 * "Något fel?" på produktsidan (ägarbeslut 2026-10-16; nytt utseende 2026-12-01, skissen
 * "KORTVYN: NÅGOT FEL?"). EN knapp per produkt — inte en per butiksrad (den togs bort
 * 2026-07-17 för att den skräpade ned listan). Arket frågar VAD som är fel som brickor, två i
 * bredd; väljer man en butiks annons pekar man ut butiken (loggan + namnet, en rad som går att
 * dra i sidled) och vad som inte stämmer med den.
 *
 * Butiksfel ⇒ `OfferReport` (admin → Länkfel, rättas mot offern). Övrigt ⇒ `ProductReport`.
 * Fungerar utloggad, precis som rutterna.
 */
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { IconCheck } from "@/components/ui/icons";
import { useLiveOffers } from "@/components/features/live-product-pricing";
import { RetailerLogo } from "@/components/features/retailer-logo";
import {
  SHEET_V2_PANEL,
  SheetV2Backdrop,
  SheetV2Body,
  SheetV2Chip,
  SheetV2Heading,
  SheetV2Primary,
  sheetV2Pick,
} from "@/components/features/sheet-v2-parts";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

type Kind = "WRONG_PRICE" | "STORE" | "WRONG_IMAGE" | "WRONG_INFO" | "DUPLICATE" | "OTHER";
type StoreReason = "WRONG_PRODUCT" | "WRONG_PRICE" | "DEAD_LINK" | "OUT_OF_STOCK";

const KINDS: Kind[] = ["WRONG_PRICE", "STORE", "WRONG_IMAGE", "WRONG_INFO", "DUPLICATE", "OTHER"];
const STORE_REASONS: StoreReason[] = ["WRONG_PRODUCT", "WRONG_PRICE", "DEAD_LINK", "OUT_OF_STOCK"];
const NOTE_MAX = 500;

/**
 * `compact` = i prisblocket, högerställd under lagerbrickan (ägaren 2026-10-16) — samma ark.
 * `productTitle` = varans namn, litet och grått över arkets rubrik (utelämnad = ingen namnrad).
 */
export function ReportProblem({
  slug,
  compact = false,
  productTitle,
}: {
  slug: string;
  compact?: boolean;
  productTitle?: string;
}) {
  const t = useTranslations("Report");
  const offers = useLiveOffers();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [storeReason, setStoreReason] = useState<StoreReason | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  // Samma butik kan ha flera annonser på en vara (annat skick eller språk): då står priset
  // med i brickan, annars hade två brickor med samma namn inte gått att skilja åt.
  const repeatedStores = useMemo(() => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const o of offers) {
      if (seen.has(o.retailer.name)) repeated.add(o.retailer.name);
      seen.add(o.retailer.name);
    }
    return repeated;
  }, [offers]);

  function reset() {
    setKind(null);
    setOfferId(null);
    setStoreReason(null);
    setNote("");
    setState("idle");
  }

  function close() {
    setOpen(false);
    // Låt arket glida ned innan innehållet nollas.
    setTimeout(reset, 300);
  }

  const ready = kind != null && (kind !== "STORE" || (offerId != null && storeReason != null));

  async function send() {
    if (!ready || state === "sending") return;
    setState("sending");
    const url = kind === "STORE" ? `/api/offers/${offerId}/report` : `/api/products/${encodeURIComponent(slug)}/report`;
    const body =
      kind === "STORE"
        ? { reason: storeReason, note: note.trim() || undefined }
        : { kind, note: note.trim() || undefined };
    try {
      const res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  const done = state === "done";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn("text-ink-muted transition-colors hover:text-ink", compact ? "shrink-0 text-[13px]" : "mt-6 text-sm")}
      >
        {t.rich("button", {
          u: (chunks) => <span className="underline underline-offset-[3px]">{chunks}</span>,
        })}
      </button>

      <BottomSheet
        open={open}
        bare
        title={done ? t("doneTitle") : t("title")}
        onClose={close}
        closeLabel={t("close")}
        background={<SheetV2Backdrop />}
        panelClassName={SHEET_V2_PANEL}
        footer={
          <div className="px-0.5">
            {done ? (
              <SheetV2Primary onClick={close}>{t("done")}</SheetV2Primary>
            ) : (
              <SheetV2Primary onClick={() => void send()} disabled={!ready || state === "sending"}>
                {state === "sending" ? t("sending") : t("send")}
              </SheetV2Primary>
            )}
          </div>
        }
      >
        {done ? (
          <SheetV2Body className="flex flex-col items-center gap-3 pb-2 pt-[22px] text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-holo-cyan text-surface">
              <IconCheck size={32} strokeWidth={2.6} />
            </span>
            <p role="status" className="text-[22px] font-bold leading-[1.2] tracking-[-0.02em]">
              {t("doneTitle")}
            </p>
          </SheetV2Body>
        ) : (
          <SheetV2Body>
            <SheetV2Heading kicker={productTitle} title={t("title")} className="pb-3" />

            <div className="grid grid-cols-2 gap-2">
              {KINDS.filter((k) => k !== "STORE" || offers.length > 0).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k);
                    if (k !== "STORE") {
                      setOfferId(null);
                      setStoreReason(null);
                    }
                  }}
                  className={cn(
                    // En rad på en vanlig telefon; på en smal (320 px) bryts "En butiks annons" på två i stället för att kapas.
                    "h-[52px] rounded-2xl border px-3.5 text-left text-[15px] font-semibold leading-[1.15] transition-colors duration-150",
                    sheetV2Pick(kind === k)
                  )}
                >
                  {t(`kind.${k}`)}
                </button>
              ))}
            </div>

            {kind === "STORE" && (
              <>
                <p className="mt-4 text-[13px] leading-[1.25] text-ink-muted">{t("whichStore")}</p>
                {/* Raden går kant till kant i arket (18 + 2 px luft) och dras i sidled. */}
                <div className="-mx-5 mt-2 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {offers.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      aria-pressed={offerId === o.id}
                      onClick={() => setOfferId(o.id)}
                      className={cn(
                        "flex h-12 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border pl-2 pr-3.5 text-sm font-semibold transition-colors duration-150",
                        sheetV2Pick(offerId === o.id)
                      )}
                    >
                      <RetailerLogo name={o.retailer.name} logoUrl={o.retailer.logoUrl} size={32} className="rounded-[9px]" />
                      {o.retailer.name}
                      {repeatedStores.has(o.retailer.name) && o.price != null && (
                        <span className="font-medium tabular-nums text-ink-muted">{formatPrice(o.price)}</span>
                      )}
                    </button>
                  ))}
                </div>

                <p className="mt-3.5 text-[13px] leading-[1.25] text-ink-muted">{t("storeQuestion")}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {STORE_REASONS.map((r) => (
                    <SheetV2Chip key={r} on={storeReason === r} onClick={() => setStoreReason(r)}>
                      {t(`storeReason.${r}`)}
                    </SheetV2Chip>
                  ))}
                </div>
              </>
            )}

            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void send();
                }
              }}
              maxLength={NOTE_MAX}
              enterKeyHint="send"
              placeholder={t("notePlaceholder")}
              aria-label={t("noteLabel")}
              className="mt-4 h-[52px] w-full rounded-2xl border border-ink/10 bg-ink/[0.06] px-4 text-base text-ink outline-none transition-colors placeholder:text-ink-muted focus:border-holo-cyan/50"
            />

            {state === "error" && (
              <p role="alert" className="mt-3 text-sm text-fall">
                {t("error")}
              </p>
            )}
          </SheetV2Body>
        )}
      </BottomSheet>
    </>
  );
}
