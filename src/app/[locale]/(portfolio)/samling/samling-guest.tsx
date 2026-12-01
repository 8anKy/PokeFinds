"use client";

/**
 * SAMLINGEN FÖR DEN SOM INTE ÄR INLOGGAD (canvasens tavlor G-B och G-C, ägarbeslut 2026-12-01).
 *
 *  - INGA KORT ÄN (G-B): exempelkort som tonar ut bakom "Se vad din samling är värd" och knappen
 *    "Skanna ditt första kort" — visa hur det ser ut i stället för en lista med fördelar.
 *  - HAR SKANNAT KORT (G-C): gästens egna kort med värde, och rutan "Sparas bara på den här
 *    telefonen" med "Skapa konto". Korten ligger i enhetens lagring (lib/guest-collection.ts) och
 *    flyttas in i kontot vid inloggning.
 *
 * ⛔ INGA PÅHITTADE TAL: exemplet bakom rubriken är bara kortbilder, aldrig ett värde eller en kurva.
 * ⛔ Gästen får inte graf, pärmar, flikar, sök, delning eller försäljning — det är kontots.
 * Förhandsvisning: släppt för alla med `FEATURE_SAMLING_V2_PUBLIC=1`, annars per enhet med
 * `/samling?v2=1`. Annars ritas den gamla gästsidan (`fallback`).
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";
import { openProductOverlay } from "@/lib/product-overlay-open";
import {
  GUEST_COLLECTION_EVENT,
  guestCollectPreview,
  guestCollectionTotals,
  loadGuestCollection,
  removeGuestItem,
  saveGuestCollection,
  type GuestItem,
} from "@/lib/guest-collection";
import { v2Price } from "./samling-v2-logic";

const WHITE_BTN = "rounded-full bg-[#fafafa] font-semibold text-[#0a0a0b]";
const GLASS_BTN = "rounded-full border border-white/10 bg-white/[0.08] font-semibold";
/** Exempelkorten bakom rubriken — katalogens egna bilder, bara som bild. */
const EXAMPLE_CARDS = [199, 200, 198, 201, 202, 151].map((n) => `https://images.pokemontcg.io/sv3pt5/${n}_hires.png`);

export function SamlingGuest(props: {
  /** Släppt för alla (servern läser `FEATURE_SAMLING_V2_PUBLIC`). */
  publicOn: boolean;
  /** Gamla gästsidan — ritas tills nya vyn är på. */
  fallback: ReactNode;
}) {
  const t = useTranslations("CollectionV2");
  const tc = useTranslations("Collection");
  const tp = useTranslations("Portfolios");
  const router = useRouter();
  const [on, setOn] = useState(props.publicOn);
  const [items, setItems] = useState<GuestItem[] | null>(null);
  const [openItem, setOpenItem] = useState<GuestItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (guestCollectPreview()) setOn(true);
    const read = () => setItems(loadGuestCollection());
    read();
    window.addEventListener(GUEST_COLLECTION_EVENT, read);
    return () => window.removeEventListener(GUEST_COLLECTION_EVENT, read);
  }, []);

  if (!on) return <>{props.fallback}</>;

  const list = items ?? [];
  const totals = guestCollectionTotals(list);
  const hideHeader = <style>{`@media (max-width: 1023.98px){[data-mobile-site-header]{display:none}}`}</style>;

  if (list.length === 0) {
    return (
      <div className="mx-auto -mt-3 max-w-md px-1.5 pb-6" data-samling-guest="empty">
        {hideHeader}
        <div aria-hidden="true" className="relative">
          <div className="grid grid-cols-3 gap-x-2.5 gap-y-[18px] pt-3">
            {EXAMPLE_CARDS.map((src) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src} src={src} alt="" loading="lazy" decoding="async" draggable={false} className="w-full rounded-md bg-[#121214] object-cover opacity-60" style={{ aspectRatio: "63 / 88" }} />
            ))}
          </div>
          <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.35) 38%, rgba(0,0,0,0.96) 78%, #000000 92%)" }} />
        </div>
        <div className="relative -mt-[88px] flex flex-col">
          <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.03em]">{t("guestTitle")}</h1>
          <p className="mt-2 text-[15px] leading-snug text-[#a1a1aa]">{t("guestBody")}</p>
          <Link href="/skanna" className={`mt-5 flex h-[52px] items-center justify-center text-base ${WHITE_BTN}`}>
            {t("guestScan")}
          </Link>
          <div className="mt-2.5 flex gap-2.5">
            <Link href="/logga-in?callbackUrl=%2Fsamling" className={`flex h-[52px] flex-1 items-center justify-center text-base ${GLASS_BTN}`}>
              {tc("guestLogin")}
            </Link>
            <Link href="/registrera" className={`flex h-[52px] flex-1 items-center justify-center text-base ${GLASS_BTN}`}>
              {tc("guestRegister")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const close = () => setSheetOpen(false);
  return (
    <div className="mx-auto -mt-3 max-w-md px-1.5 pb-6" data-samling-guest="local">
      {hideHeader}
      <div className="flex h-11 items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-[-0.03em]">{tc("h1")}</h1>
        <Link href="/logga-in?callbackUrl=%2Fsamling" className="flex h-11 items-center px-1 text-[15px] font-semibold text-[#e4e4e7]">
          {tc("guestLogin")}
        </Link>
      </div>

      <div className="mt-6 flex flex-col items-center gap-2">
        <div className="text-[13px] text-[#a1a1aa]">{tc("totalValueLabel")}</div>
        <div className="text-5xl font-bold leading-none tracking-[-0.035em] tabular-nums">{v2Price(totals.valueOre)}</div>
        <div className="flex h-7 items-center text-sm font-medium text-[#a1a1aa]">{t("guestCards", { count: totals.cards })}</div>
      </div>

      <div className="mt-6 rounded-[22px] bg-white/[0.05] p-[18px]">
        <div className="text-[17px] font-semibold tracking-tight">{t("guestLocalTitle")}</div>
        <div className="mt-[5px] text-sm leading-snug text-[#a1a1aa]">{t("guestLocalBody")}</div>
        <Link href="/registrera" className={`mt-3.5 flex h-[50px] w-full items-center justify-center text-base ${WHITE_BTN}`}>
          {tc("guestRegister")}
        </Link>
      </div>

      <div className="mt-[18px] grid grid-cols-3 gap-x-2.5 gap-y-[18px]">
        {list.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setOpenItem(item);
              setSheetOpen(true);
            }}
            aria-label={item.name}
            className="flex w-full flex-col gap-1.5 text-left"
            data-samling-tile
          >
            <span className="relative block w-full rounded-[7px]" style={{ aspectRatio: "63 / 88" }}>
              {item.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.imageUrl} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full rounded-md bg-[#121214] object-cover" />
              ) : (
                <span className="absolute inset-0 rounded-md bg-[#121214]" />
              )}
              {item.quantity > 1 && (
                <span className="absolute bottom-[5px] right-[5px] flex h-5 items-center rounded-full border border-white/[0.18] bg-[rgba(10,10,11,0.74)] px-[7px] text-[11px] font-bold tabular-nums backdrop-blur-sm">×{item.quantity}</span>
              )}
            </span>
            <span className="w-full truncate text-xs text-[#a1a1aa]">{item.name}</span>
            <span className="-mt-[3px] text-sm font-semibold tabular-nums">{v2Price(item.valueOre)}</span>
          </button>
        ))}
      </div>

      {mounted &&
        createPortal(
          <div className={`fixed inset-0 z-[70] ${sheetOpen ? "" : "pointer-events-none"}`} data-samling-sheets>
            <V2Sheet open={sheetOpen} title={openItem?.name ?? ""} closeLabel={tp("close")} onClose={close} hideTitle>
              {openItem && (
                <div>
                  <div className="flex items-center gap-4">
                    {openItem.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={openItem.imageUrl} alt="" className="h-[134px] w-24 shrink-0 rounded-[7px] object-cover" style={{ transform: "rotate(-3deg)", boxShadow: "0 20px 34px -14px rgba(0,0,0,0.9)" }} />
                    ) : (
                      <span className="h-[134px] w-24 shrink-0 rounded-[7px] bg-white/[0.06]" />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="text-xl font-bold leading-tight tracking-tight">{openItem.name}</div>
                      {openItem.setName && <div className="mt-[3px] text-[13px] text-[#d4d4d8]">{openItem.setName}</div>}
                      <div className="mt-2.5 text-[30px] font-bold leading-none tracking-tight tabular-nums">{v2Price(openItem.valueOre)}</div>
                      <div className="mt-1.5 text-xs text-[#a1a1aa]">{t("guestValuedAt")}</div>
                    </div>
                  </div>
                  <div className="mt-[18px] flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const next = removeGuestItem(list, openItem.id);
                        saveGuestCollection(next);
                        close();
                      }}
                      className={`h-[52px] flex-1 whitespace-nowrap px-4 text-[15px] ${GLASS_BTN}`}
                    >
                      {t("guestRemove")}
                    </button>
                    {openItem.slug && (
                      <button
                        type="button"
                        onClick={() => {
                          const slug = openItem.slug!;
                          close();
                          if (!openProductOverlay(slug)) router.push(`/produkter/${slug}`);
                        }}
                        className={`h-[52px] flex-[1.3] whitespace-nowrap text-[15px] ${WHITE_BTN}`}
                      >
                        {t("viewProduct")}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </V2Sheet>
          </div>,
          document.body
        )}
    </div>
  );
}
