/**
 * NYA SAMLINGENS RENA LOGIK — inga React-beroenden, så den går att testa utan att dra in arken.
 * Används av samling-v2.tsx och samling-v2-card-sheet.tsx.
 */
import { formatPrice as exactPrice } from "@/lib/format";
import { CONDITION_PERCENT, CONDITION_PERCENT_BAND_ORE, PRICED_CONDITIONS, type PricedCondition } from "@/lib/condition-prices";
import type { CollectionRow } from "./collection-row";
import { oreToKr } from "./profit";

/**
 * Nya samlingens belopp: hela kronor från 100 kr (som på tavlan — "3 136 kr"), ören under det
 * ("82,05 kr"). Bara VISNING: allt räknas och lagras i öre som förut.
 */
export function v2Price(ore: number | null | undefined): string {
  if (ore == null) return "–";
  return Math.abs(ore) >= 10_000 ? exactPrice(Math.round(ore / 100) * 100) : exactPrice(ore);
}
export const STAR_PATH = "M12 3.4l2.65 5.4 5.95.85-4.3 4.2 1 5.9L12 16.95 6.7 19.75l1-5.9-4.3-4.2 5.95-.85L12 3.4Z";

/** Ett exemplar i arket. Flera delar `lotId` när köpet hade antal > 1. */
export interface CopyDraft {
  lotId: string;
  key: string;
  /** Köppris i kronor som redigerbar sträng. Tomt = inget pris. */
  price: string;
  condition: string;
  gradingCompany: string;
  grade: string;
  remove: boolean;
  /** Pärmens id (standardpärmens riktiga id, aldrig null här). */
  portfolioId: string | null;
}

export function draftsFor(lots: readonly CollectionRow[], defaultPortfolioId: string | null): CopyDraft[] {
  const out: CopyDraft[] = [];
  for (const lot of lots) {
    for (let i = 0; i < lot.quantity; i++) {
      out.push({
        lotId: lot.id,
        key: `${lot.id}:${i}`,
        price: oreToKr(lot.purchasePrice),
        condition: lot.condition,
        gradingCompany: lot.gradingCompany ?? "",
        grade: lot.grade ?? "",
        remove: false,
        portfolioId: lot.portfolioId ?? defaultPortfolioId,
      });
    }
  }
  return out;
}

export function draftDiffers(d: CopyDraft, lot: CollectionRow, defaultPortfolioId: string | null): boolean {
  return (
    d.remove ||
    d.price.trim() !== oreToKr(lot.purchasePrice).trim() ||
    d.condition !== lot.condition ||
    d.gradingCompany !== (lot.gradingCompany ?? "") ||
    d.grade !== (lot.grade ?? "") ||
    d.portfolioId !== (lot.portfolioId ?? defaultPortfolioId)
  );
}

/**
 * Värdet per styck för ett exemplar medan man ändrar skicket. Servern har redan värderat köpet
 * på sitt SPARADE skick; byter man skick räknas NM-priset fram ur det och om med det nya skickets
 * procent (samma två tabeller som överallt, lib/condition-prices). Graderat och förseglat följer
 * inte skicket — de behåller serverns värde tills arket sparat och sidan läst om.
 */
export function liveUnitValue(lot: CollectionRow, d: Pick<CopyDraft, "condition" | "gradingCompany" | "grade">): number | null {
  const v = lot.estimatedValue;
  if (v == null || lot.sealed) return v;
  const wasGraded = !!(lot.gradingCompany && lot.grade);
  const isGraded = !!(d.gradingCompany && d.grade);
  if (wasGraded || isGraded || d.condition === lot.condition) return v;
  const from = lot.condition as PricedCondition;
  const to = d.condition as PricedCondition;
  if (!PRICED_CONDITIONS.includes(from) || !PRICED_CONDITIONS.includes(to)) return v;
  const nmLow = (v * 100) / CONDITION_PERCENT.low[from];
  const band = nmLow >= CONDITION_PERCENT_BAND_ORE ? "high" : "low";
  const nm = (v * 100) / CONDITION_PERCENT[band][from];
  return Math.round((nm * CONDITION_PERCENT[band][to]) / 100);
}

/** Minsta lyft för att ett kort ska visas som "top mover": 20 kr OCH 5 % på sju dagar. */
export const MOVER_MIN_GAIN_ORE = 2000;
export const MOVER_MIN_PERCENT = 5;

export interface MoverInput {
  id: string;
  /** Värdet per styck i dag (öre), eller null = okänt. */
  value: number | null;
  /** Sju dagars förändring i procent. */
  percent: number;
}

/**
 * Top movers som är värda en plats på skärmen. Förut rangordnades listan på PROCENT ensamt, så ett
 * kort för 3 kr som gått upp 1 kr ("+50 %") låg överst — ett tal som inte betyder något (ägaren
 * 2026-12-01: "the numbers don't look good"). Nu räknas lyftet i KRONOR (dagens värde mot värdet
 * för sju dagar sedan), det måste vara minst 20 kr och 5 %, och störst lyft kommer först. Samma
 * trösklar som veckopushens "största lyft". Klarar inget kort gränsen visas ingen rad alls.
 */
export function pickMovers<T extends MoverInput>(movers: readonly T[], max = 2): (T & { gain: number })[] {
  return movers
    .flatMap((m) => {
      if (m.value == null || m.value <= 0 || m.percent <= 0) return [];
      const gain = Math.round(m.value - m.value / (1 + m.percent / 100));
      return gain >= MOVER_MIN_GAIN_ORE && m.percent >= MOVER_MIN_PERCENT ? [{ ...m, gain }] : [];
    })
    .sort((a, b) => b.gain - a.gain)
    .slice(0, max);
}
