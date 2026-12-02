"use client";

import { useTranslations } from "next-intl";
import { restockAlertsPausedClient } from "@/lib/restock-alerts-pause";
import { ExploreSheet } from "@/components/features/explore-sheet";
import {
  SheetV2Primary,
  SheetV2ProMark,
  SheetV2Row,
  SheetV2Switch,
} from "@/components/features/sheet-v2-parts";

export type WatchScope = "item" | "set";

interface WatchBellSheetProps {
  open: boolean;
  onClose: () => void;
  /** Slår om valet direkt (reglaget): varan eller hela setet. */
  onToggle: (scope: WatchScope) => void;
  /** Gratiskontots tryck på den låsta set-raden → paywall-arket. */
  onPro: () => void;
  productTitle: string;
  /** Null = produkten har inget set ännu → set-valet visas inte alls. */
  setName: string | null;
  /** Bevakas setet redan? */
  setWatched: boolean;
  itemWatched: boolean;
  /** Gratiskonto → set-valet är låst och leder till paywall-arket. */
  isPro: boolean;
  /** En skrivning pågår — reglagen väntar. */
  saving: boolean;
}

/**
 * Valet bakom långtrycket på klockan: bevaka VARAN eller HELA SETET.
 *
 * NYA UTSEENDET (ägarens godkända skiss 2026-11-27, "UTFORSKA: HÅLL IN KLOCKAN"; byggt
 * 2026-12-01): varans namn litet och grått, rubriken "Bevaka", två rader med reglage och
 * en vit "Klar". Reglagen ÄR valen — ett tryck slår på eller av direkt, precis som
 * bekräftelsen gjorde förut ("Bevaka" / "Sluta bevaka"), och "Klar" stänger bara arket.
 * Telefon = appens bottenark, bred skärm = panelen till höger (`ExploreSheet`).
 *
 * ⛔ Bygg ingen popover ankrad vid klockan — klockan sitter i ett kort med
 * `overflow-hidden` och `transform`, exakt den situation som gjorde att
 * snabbtilläggets popover ritades INUTI kortet.
 *
 * Set-valet SAKNAS helt när produkten inte har något set (färska auto-importer
 * får sitt setId först av nattens sealed-import). Ett låst val vi inte kan uppfylla
 * är sämre än inget val: det ser ut som en Pro-spärr fast det är en datalucka.
 */
export function WatchBellSheet({
  open,
  onClose,
  onToggle,
  onPro,
  productTitle,
  setName,
  setWatched,
  itemWatched,
  isPro,
  saving,
}: WatchBellSheetProps) {
  const t = useTranslations("Watch");
  /**
   * ⛔ KLOCKAN RENDERAS BARA FÖR SEALED och skapar BARA ett restock-larm
   * (`priceAlert: false` i watch-bell.tsx). Under pausen sparar den alltså
   * produkten men larmar aldrig — raden måste säga det, annars är arket ett
   * löfte. Set-valet låses helt: det ÄR restock-larmen och inget annat.
   */
  const restockPaused = restockAlertsPausedClient();
  const setLocked = !isPro || restockPaused;

  return (
    <ExploreSheet
      open={open}
      title={t("sheetTitle")}
      kicker={productTitle}
      onClose={onClose}
      closeLabel={t("close")}
      footer={<SheetV2Primary onClick={onClose}>{t("done")}</SheetV2Primary>}
    >
      <SheetV2Row
        label={t("scopeItem")}
        sub={
          itemWatched
            ? t("scopeItemRemove")
            : restockPaused
              ? t("scopeItemPaused")
              : t("scopeItemHint")
        }
        checked={itemWatched}
        disabled={saving}
        onClick={() => onToggle("item")}
        trailing={<SheetV2Switch on={itemWatched} dim={saving} />}
      />

      {setName &&
        (setLocked ? (
          // Låst rad. PRO-märket öppnar paywall-arket — men aldrig när låset beror på
          // PAUSEN: att skicka någon till kassan för en funktion vi stängt av är precis
          // det felet den här grinden finns för. Då står ett nedtonat reglage där.
          <SheetV2Row
            label={t("scopeSet", { set: setName })}
            sub={restockPaused ? t("scopeSetPaused") : t("scopeSetPro")}
            disabled={restockPaused}
            onClick={onPro}
            trailing={
              restockPaused ? <SheetV2Switch on={setWatched} dim /> : <SheetV2ProMark>{t("proMark")}</SheetV2ProMark>
            }
          />
        ) : (
          <SheetV2Row
            label={t("scopeSet", { set: setName })}
            sub={setWatched ? t("scopeSetRemove") : t("scopeSetHint")}
            checked={setWatched}
            disabled={saving}
            onClick={() => onToggle("set")}
            trailing={<SheetV2Switch on={setWatched} dim={saving} />}
          />
        ))}
    </ExploreSheet>
  );
}
