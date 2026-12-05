"use client";

/**
 * KORTETS ARK i nya samlingen (canvasens tavla "Kortets ark", ägarbeslut 2026-12-01).
 *
 * Ett tryck på ett kort öppnar arket: kortet, värdet, vinsten mot inköp, stjärnan, en remsa med
 * varje exemplar och fyra rutor (Skick · Köpt för · Gradering · Pärm) som var och en öppnar ett
 * litet ark. Under dem "Visa produkt" och "Sälj på Tradera", sist borttagningen.
 *
 * ⛔ INGEN SPARA-KNAPP: ändringarna skrivs när arket stängs (eller när man går vidare till
 *    produkten/säljflödet). Samma plan som förr — `planCopyEdits` viker ihop exemplaren till köp:
 *    ett exemplar som fått egna uppgifter blir ett eget köp, aldrig ett snitt.
 * ⛔ PÄRMEN ÄR KÖPETS, inte exemplarets: byter man pärm på ett exemplar följer hela köpet med
 *    (ett köp med antal 3 är tre oskiljaktiga kort i databasen).
 * ⛔ Tomt prisfält = "vet inte" (null), aldrig 0 kr.
 * ⛔ INKÖPSDATUMET (ägaren 2026-12-05: "man ser inte när man köpte") står i Köpt för-arket och är
 *    KÖPETS, som pärmen: det skrivs direkt (PATCH purchaseDate) och gäller alla exemplar i köpet.
 *    Saknas det visas när posten lades in — aldrig ett påhittat köpdatum.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { apiFetch } from "@/lib/client-api";
import { planCopyEdits } from "@/lib/collection-lots";
import { parseKronorToOre } from "@/lib/purchase-price";
import { COLLECTION_GRADING_ISSUERS, gradesForCollectionIssuer } from "@/lib/graded-slab";
import { PRICED_CONDITIONS } from "@/lib/condition-prices";
import { SEALED_CONDITION_OPENED, SEALED_ITEM_CONDITIONS } from "@/lib/collection-labels";
import { SamlingSheet as V2Sheet } from "./samling-v2-panel";
import type { PortfolioSummary } from "@/lib/portfolios-client";
import type { CollectionRow } from "./collection-row";
import { STAR_PATH, draftDiffers, draftsFor, liveUnitValue, v2Price, type CopyDraft } from "./samling-v2-logic";

const TQ = "#2dd4bf";
const GREY = "#a1a1aa";
const formatPrice = v2Price;
const COND_SHORT: Record<string, string> = { MINT: "M", NEAR_MINT: "NM", EXCELLENT: "EX", GOOD: "GD", LIGHT_PLAYED: "LP", PLAYED: "PL", POOR: "PO" };

/** Skriver arkets ändringar. Returnerar hur många skrivningar som föll och hur många exemplar som togs bort. */
export async function saveDrafts(
  lots: readonly CollectionRow[],
  drafts: readonly CopyDraft[],
  defaultPortfolioId: string | null
): Promise<{ failed: number; removed: number }> {
  const plan = planCopyEdits(
    lots,
    drafts.map((d) => {
      const parsed = parseKronorToOre(d.price);
      const lot = lots.find((l) => l.id === d.lotId);
      return {
        lotId: d.lotId,
        remove: d.remove,
        // Ogiltig inmatning behåller köpets pris i stället för att tyst nolla det.
        purchasePrice: parsed.kind === "ok" ? parsed.ore : parsed.kind === "empty" ? null : (lot?.purchasePrice ?? null),
        condition: d.condition,
        // Bolag UTAN betyg säger ingenting om kortet — då är det ograderat.
        gradingCompany: d.gradingCompany && d.grade ? d.gradingCompany : null,
        grade: d.gradingCompany && d.grade ? d.grade : null,
      };
    })
  );
  /** Pärmen köpet ska ligga i efter sparandet (null = standardpärmen). */
  const binderOf = (lot: CollectionRow): string | null => {
    const d = drafts.find((x) => x.lotId === lot.id && !x.remove) ?? drafts.find((x) => x.lotId === lot.id);
    const id = d?.portfolioId ?? lot.portfolioId ?? defaultPortfolioId;
    return id === defaultPortfolioId ? null : id;
  };
  let failed = 0;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {
      failed += 1;
    }
  };
  const deleted = new Set(plan.deletes.map((l) => l.id));
  for (const lot of plan.deletes) await run(() => apiFetch(`/api/collection/${lot.id}`, { method: "DELETE" }));
  const patched = new Set<string>();
  for (const { lot, quantity, purchasePrice, condition, gradingCompany, grade } of plan.patches) {
    patched.add(lot.id);
    const portfolioId = binderOf(lot);
    await run(() =>
      apiFetch(`/api/collection/${lot.id}`, {
        method: "PATCH",
        body: { quantity, purchasePrice, condition, gradingCompany, grade, ...(portfolioId !== (lot.portfolioId ?? null) ? { portfolioId } : {}) },
      })
    );
  }
  // Köp som bara bytt pärm (inget annat ändrat) står inte i planen.
  for (const lot of lots) {
    if (deleted.has(lot.id) || patched.has(lot.id)) continue;
    const portfolioId = binderOf(lot);
    if (portfolioId !== (lot.portfolioId ?? null)) await run(() => apiFetch(`/api/collection/${lot.id}`, { method: "PATCH", body: { portfolioId } }));
  }
  // ⛔ SIST — en skapelse kan STAPLA på ett köp, och gör den det innan köpet skrivits om försvinner exemplaren.
  for (const { lot, quantity, purchasePrice, condition, gradingCompany, grade } of plan.creates) {
    const portfolioId = binderOf(lot);
    await run(() =>
      apiFetch("/api/collection", {
        method: "POST",
        body: {
          ...(lot.cardId ? { cardId: lot.cardId } : {}),
          ...(lot.productId ? { productId: lot.productId } : {}),
          quantity,
          condition,
          language: lot.language,
          ...(purchasePrice != null ? { purchasePrice } : {}),
          ...(lot.purchaseDate ? { purchaseDate: lot.purchaseDate } : {}),
          ...(gradingCompany ? { gradingCompany } : {}),
          ...(grade ? { grade } : {}),
          ...(portfolioId ? { portfolioId } : {}),
          ...(lot.favorite ? { favorite: true } : {}),
        },
      })
    );
  }
  return { failed, removed: plan.removed };
}

function Check({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: "none", stroke: TQ, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", opacity: on ? 1 : 0 }}>
      <path d="m5 12 5 5 9-10" />
    </svg>
  );
}

/** Ordrad med tunn turkos linje under det valda — appens val-form. */
function WordRow<T extends string>(props: { options: readonly { value: T; label: string }[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="-mx-5 flex gap-[18px] overflow-x-auto px-5 [scrollbar-width:none]">
      {props.options.map((o) => (
        <button key={o.value} type="button" onClick={() => props.onPick(o.value)} aria-pressed={o.value === props.value} className="h-[46px] min-w-7 shrink-0 whitespace-nowrap text-base font-semibold" style={{ color: o.value === props.value ? "#fafafa" : GREY }}>
          <span className="pb-[5px]" style={{ borderBottom: `2px solid ${o.value === props.value ? TQ : "transparent"}` }}>
            {o.label}
          </span>
        </button>
      ))}
    </div>
  );
}

type Sub = "cond" | "paid" | "grade" | "binder";

export function SamlingCardSheet(props: {
  /** Köpen arket gäller (ett korts alla köp, eller allt som valts i väljläget). null = stängt. */
  lots: CollectionRow[] | null;
  portfolios: PortfolioSummary[];
  isPro: boolean;
  /** Arket är stängt. `changed` = något skrevs (sidan ska läsas om). */
  onClosed: (result: {
    changed: boolean;
    /** Bara stjärnan ändrades (ingen "uppdaterad"-kvittens då). */
    favOnly: boolean;
    failed: number;
    removed: number;
    /** Ett kort fick en gradering i arket (gratiskontot får se slabben i Pro-arket). */
    graded?: Pick<CollectionRow, "name" | "imageUrl" | "gradingCompany" | "grade">;
  }) => void;
  onViewProduct: (lot: CollectionRow) => void;
  onSell: (lot: CollectionRow) => void;
}) {
  const t = useTranslations("CollectionV2");
  const tc = useTranslations("Collection");
  const tp = useTranslations("Portfolios");
  const tCond = useTranslations("Condition");
  const defaultPortfolioId = props.portfolios.find((p) => p.isDefault)?.id ?? null;
  const many = props.portfolios.length > 1;

  // Arket ligger alltid i sidan (det glider ned när det stängs): de senast visade köpen ritas kvar under tiden.
  const [lots, setLots] = useState<CollectionRow[]>([]);
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<CopyDraft[]>([]);
  const [index, setIndex] = useState(0);
  const [sub, setSub] = useState<Sub | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [fav, setFav] = useState<Record<string, boolean>>({});
  const favTouched = useRef(false);
  /** Inköpsdatumet skrevs direkt (sidan ska läsas om, men ingen "uppdaterad"-kvittens krävs). */
  const dateTouched = useRef(false);
  const locale = useLocale();
  const closing = useRef(false);

  useEffect(() => {
    if (!props.lots) return;
    setLots(props.lots);
    setDrafts(draftsFor(props.lots, defaultPortfolioId));
    setIndex(0);
    setSub(null);
    setSubOpen(false);
    setFav(Object.fromEntries(props.lots.map((l) => [l.id, !!l.favorite])));
    favTouched.current = false;
    dateTouched.current = false;
    closing.current = false;
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.lots]);

  const active = drafts[Math.min(index, drafts.length - 1)] ?? null;
  const lot = active ? lots.find((l) => l.id === active.lotId) ?? null : null;
  const lotById = useMemo(() => new Map(lots.map((l) => [l.id, l])), [lots]);
  const marked = drafts.filter((d) => d.remove).length;
  const dirty = drafts.some((d) => {
    const l = lotById.get(d.lotId);
    return l ? draftDiffers(d, l, defaultPortfolioId) : false;
  });

  /** Stänger arket och skriver det som ändrats. `then` körs efter stängningen (produktvy, säljflöde). */
  async function close(then?: () => void) {
    if (closing.current) return;
    closing.current = true;
    setSubOpen(false);
    setOpen(false);
    let failed = 0;
    let removed = 0;
    if (dirty) ({ failed, removed } = await saveDrafts(lots, drafts, defaultPortfolioId));
    const newGrade = drafts.find((d) => {
      const l = lotById.get(d.lotId);
      return !d.remove && !!d.gradingCompany && !!d.grade && !!l && !l.sealed && (l.gradingCompany !== d.gradingCompany || l.grade !== d.grade);
    });
    const gradedLot = newGrade ? lotById.get(newGrade.lotId) : undefined;
    props.onClosed({
      changed: dirty || favTouched.current || dateTouched.current,
      favOnly: !dirty,
      failed,
      removed,
      graded: newGrade && gradedLot && failed === 0 ? { name: gradedLot.name, imageUrl: gradedLot.imageUrl, gradingCompany: newGrade.gradingCompany, grade: newGrade.grade } : undefined,
    });
    then?.();
  }

  function patch(p: Partial<CopyDraft>) {
    if (!active) return;
    // Pärmen är köpets: alla exemplar ur samma köp följer med.
    if (p.portfolioId !== undefined) setDrafts((prev) => prev.map((d) => (d.lotId === active.lotId ? { ...d, portfolioId: p.portfolioId ?? null } : d)));
    else setDrafts((prev) => prev.map((d) => (d.key === active.key ? { ...d, ...p } : d)));
  }

  /** Stjärnan gäller VARAN: alla köp av samma kort/produkt i arket. Skrivs direkt. */
  function toggleFav() {
    if (!lot) return;
    const same = lots.filter((l) => (lot.cardId || lot.productId ? l.cardId === lot.cardId && l.productId === lot.productId : l.id === lot.id));
    const next = !same.some((l) => fav[l.id]);
    favTouched.current = true;
    setFav((prev) => ({ ...prev, ...Object.fromEntries(same.map((l) => [l.id, next])) }));
    for (const l of same) void apiFetch(`/api/collection/${l.id}`, { method: "PATCH", body: { favorite: next } }).catch(() => undefined);
  }

  const sealed = !!lot?.sealed;
  const graded = !!(active?.gradingCompany && active.grade);
  const condLabel = (value: string, isSealed: boolean) => (isSealed ? (value === SEALED_CONDITION_OPENED ? t("sealedOpened") : t("sealedClosed")) : tCond(value));
  const unit = lot && active ? liveUnitValue(lot, active) : null;
  const live = drafts.filter((d) => !d.remove);
  const sum = live.reduce((a, d) => {
    const l = lotById.get(d.lotId);
    const v = l ? liveUnitValue(l, d) : null;
    return a + (v ?? 0);
  }, 0);
  // Vinsten mot inköp: bara exemplar som har BÅDE pris och värde.
  let paid = 0;
  let gain = 0;
  let costed = 0;
  for (const d of live) {
    const l = lotById.get(d.lotId);
    const parsed = parseKronorToOre(d.price);
    const v = l ? liveUnitValue(l, d) : null;
    if (parsed.kind !== "ok" || v == null) continue;
    costed += 1;
    paid += parsed.ore;
    gain += v - parsed.ore;
  }
  /** Köpets datum (YYYY-MM-DD) skrivs direkt — det hör till köpet, inte exemplaret. */
  function setPurchaseDate(value: string) {
    if (!lot) return;
    const iso = value ? new Date(`${value}T12:00:00Z`).toISOString() : null;
    const id = lot.id;
    dateTouched.current = true;
    setLots((prev) => prev.map((l) => (l.id === id ? { ...l, purchaseDate: iso } : l)));
    void apiFetch(`/api/collection/${id}`, { method: "PATCH", body: { purchaseDate: iso } }).catch(() => undefined);
  }
  const dateValue = lot?.purchaseDate ? lot.purchaseDate.slice(0, 10) : "";
  const addedText = lot?.addedAt ? new Date(lot.addedAt).toLocaleDateString(locale === "en" ? "en-GB" : "sv-SE", { day: "numeric", month: "long", year: "numeric" }) : null;
  const signKr = (ore: number) => `${ore < 0 ? "−" : "+"}${formatPrice(Math.abs(ore))}`;
  const signPct = (part: number, whole: number) => `${part < 0 ? "−" : "+"}${whole > 0 ? Math.abs(Math.round((part / whole) * 100)) : 0} %`;
  const favOn = !!(lot && fav[lot.id]);
  const binderName = (id: string | null) => props.portfolios.find((p) => p.id === id)?.name ?? "";
  const priceText = (() => {
    if (!active) return "";
    const parsed = parseKronorToOre(active.price);
    return parsed.kind === "ok" ? formatPrice(parsed.ore) : t("add");
  })();
  const gradeText = graded && active ? `${active.gradingCompany} ${active.grade}` : t("ungraded");

  const tiles: { key: Sub; label: string; value: string; disabled?: boolean; wide?: boolean }[] = !active
    ? []
    : [
        { key: "cond", label: t("condition"), value: graded ? t("followsGrade") : condLabel(active.condition, sealed), disabled: graded },
        { key: "paid", label: t("paidFor"), value: priceText },
        ...(sealed ? [] : [{ key: "grade" as const, label: t("grading"), value: gradeText }]),
        ...(many ? [{ key: "binder" as const, label: tp("pickerLabel"), value: binderName(active.portfolioId), wide: sealed }] : []),
      ];
  const copyTag = (d: CopyDraft) => {
    const l = lotById.get(d.lotId);
    if (d.remove) return t("willRemove");
    if (l?.traderaListed) return t("forSale");
    if (d.gradingCompany && d.grade) return `${d.gradingCompany} ${d.grade}`;
    return l?.sealed ? condLabel(d.condition, true) : (COND_SHORT[d.condition] ?? "");
  };
  const subTitle = sub === "cond" ? t("condition") : sub === "paid" ? t("paidFor") : sub === "grade" ? t("grading") : tp("pickerLabel");
  const openSub = (s: Sub) => {
    setSub(s);
    setSubOpen(true);
  };
  const condOptions = sealed ? [...SEALED_ITEM_CONDITIONS] : [...PRICED_CONDITIONS];

  return (
    <>
      <V2Sheet open={open} title={lot?.name ?? ""} closeLabel={tp("close")} onClose={() => void close()} hideTitle>
        {lot && active && (
          <div data-samling-card-sheet>
            <div className="relative -mx-5 -mt-1 overflow-hidden px-5 pb-4 pt-3">
              {lot.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lot.imageUrl} alt="" aria-hidden="true" className="pointer-events-none absolute left-[-10%] top-[-40%] w-[120%] opacity-[0.42]" style={{ filter: "blur(34px) saturate(1.3)" }} />
              )}
              <div aria-hidden="true" className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(18,18,20,0.25), #121214 96%)" }} />
              <button
                type="button"
                onClick={toggleFav}
                aria-label={favOn ? t("unfav") : t("fav")}
                aria-pressed={favOn}
                className="absolute right-4 top-2 z-[1] flex h-11 w-11 items-center justify-center rounded-full border border-white/[0.14] bg-[rgba(30,30,34,0.6)]"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: favOn ? TQ : "none", stroke: favOn ? TQ : "#fafafa", strokeWidth: 1.8, strokeLinejoin: "round" }}>
                  <path d={STAR_PATH} />
                </svg>
              </button>
              <div className="relative flex items-center gap-4">
                {lot.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={lot.imageUrl} alt="" className="h-[134px] w-24 shrink-0 rounded-[7px]" style={{ objectFit: sealed ? "contain" : "cover", transform: "rotate(-3deg)", boxShadow: "0 20px 34px -14px rgba(0,0,0,0.9)" }} />
                ) : (
                  <span className="h-[134px] w-24 shrink-0 rounded-[7px] bg-white/[0.06]" />
                )}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="pr-12 text-xl font-bold leading-tight tracking-tight">{lot.name}</div>
                  {(lot.setName || sealed) && <div className="mt-[3px] text-[13px] text-[#d4d4d8]">{sealed ? t("sealed") : lot.setName}</div>}
                  <div className="mt-2.5 text-[30px] font-bold leading-none tracking-tight tabular-nums">{unit != null ? formatPrice(unit) : "–"}</div>
                  {graded && props.isPro && lot.gradedValue !== undefined && lot.gradingCompany === active.gradingCompany && lot.grade === active.grade && (
                    <div className="mt-1 text-xs text-[#d4d4d8]">
                      {lot.gradedValue ? tc("gridGradedSold", { source: lot.gradedValue.source === "ebay" ? "eBay" : "Tradera", count: lot.gradedValue.count }) : tc("gridGradedNoSales")}
                    </div>
                  )}
                  {lot.valueSource && !graded && (
                    <div className="mt-1 text-xs text-[#d4d4d8]" data-value-source-line>
                      {lot.valueSource.kind === "tradera" ? t("traderaSalesLine", { count: lot.valueSource.sales }) : t("cmFallbackLine")}
                    </div>
                  )}
                  {live.length > 1 && <div className="mt-1 text-[13px] tabular-nums text-[#d4d4d8]">{t("sumLine", { count: live.length, value: formatPrice(sum) })}</div>}
                  {costed > 0 && (
                    <div className="mt-1 text-[13px] font-semibold tabular-nums" style={{ color: gain >= 0 ? TQ : GREY }}>
                      {t("vsPurchase", { amount: signKr(gain), percent: signPct(gain, paid) })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {drafts.length > 1 && (
              <div className="-mx-5 mt-1 flex gap-3 overflow-x-auto px-5 pb-0.5 pt-1 [scrollbar-width:none]">
                {drafts.map((d, i) => {
                  const l = lotById.get(d.lotId);
                  const on = d.key === active.key;
                  return (
                    <button key={d.key} type="button" onClick={() => setIndex(i)} aria-label={t("copyN", { n: i + 1 })} aria-pressed={on} className="flex shrink-0 flex-col items-center gap-1.5">
                      {l?.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={l.imageUrl} alt="" className="block h-[67px] w-12 rounded" style={{ objectFit: l.sealed ? "contain" : "cover", boxShadow: `0 0 0 2px ${d.remove ? "#71717a" : on ? TQ : "transparent"}`, opacity: d.remove ? 0.35 : 1 }} />
                      ) : (
                        <span className="block h-[67px] w-12 rounded bg-white/[0.06]" style={{ boxShadow: `0 0 0 2px ${on ? TQ : "transparent"}` }} />
                      )}
                      <span className="text-[11px] font-semibold" style={{ color: on ? "#fafafa" : GREY }}>
                        {copyTag(d)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-3.5 grid grid-cols-2 gap-2">
              {tiles.map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  disabled={tile.disabled}
                  onClick={() => openSub(tile.key)}
                  className="flex h-[62px] items-center justify-between gap-2 rounded-2xl bg-white/[0.05] px-3.5 text-left"
                  style={{ gridColumn: tile.wide ? "1 / -1" : undefined, opacity: tile.disabled ? 0.45 : 1 }}
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-xs text-[#a1a1aa]">{tile.label}</span>
                    <span className="truncate text-[15px] font-semibold">{tile.value}</span>
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" style={{ fill: "none", stroke: GREY, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              ))}
            </div>

            {marked === 0 ? (
              <div className="mt-3.5 flex gap-2.5">
                <button type="button" onClick={() => void close(() => props.onViewProduct(lot))} className="h-[52px] flex-1 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.08] text-[15px] font-semibold">
                  {t("viewProduct")}
                </button>
                <button type="button" onClick={() => void close(() => props.onSell(lot))} className="h-[52px] flex-[1.3] whitespace-nowrap rounded-full bg-[#fafafa] text-[15px] font-semibold text-[#0a0a0b]">
                  {lot.traderaListed ? t("listed") : t("sell")}
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => void close()} className="mt-3.5 h-[52px] w-full rounded-full bg-[#fafafa] text-base font-semibold text-[#0a0a0b]">
                {t("removeN", { count: marked })}
              </button>
            )}
            <button type="button" onClick={() => patch({ remove: !active.remove })} className="mt-1 h-[46px] w-full text-[15px] font-medium text-[#d4d4d8]">
              {active.remove ? t("undoRemove") : drafts.length > 1 ? t("removeCopy") : t("removeItem")}
            </button>
          </div>
        )}
      </V2Sheet>

      {/* Lilla arket ovanpå: ett val i taget. Eget lager så att det dämpar kortets ark under sig. */}
      <div className={`absolute inset-0 z-[60] ${subOpen ? "" : "pointer-events-none"}`}>
        <V2Sheet open={subOpen} title={subTitle} closeLabel={tp("close")} onClose={() => setSubOpen(false)} keyboardLift={sub === "paid"}>
          {active && sub === "cond" && (
            <div className="flex flex-col">
              {condOptions.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    patch({ condition: value });
                    setSubOpen(false);
                  }}
                  className="flex h-14 items-center justify-between border-b border-[#2a2a2f] text-left text-base font-semibold"
                >
                  <span>{condLabel(value, sealed)}</span>
                  <Check on={active.condition === value} />
                </button>
              ))}
            </div>
          )}
          {active && sub === "binder" && (
            <div className="flex flex-col">
              {props.portfolios.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    patch({ portfolioId: p.id });
                    setSubOpen(false);
                  }}
                  className="flex h-[60px] items-center justify-between border-b border-[#2a2a2f] text-left text-base font-semibold"
                >
                  <span>{p.name}</span>
                  <Check on={active.portfolioId === p.id} />
                </button>
              ))}
            </div>
          )}
          {active && sub === "paid" && (
            <div>
              <label className="mt-2 flex items-baseline gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={active.price}
                  onChange={(e) => patch({ price: e.target.value })}
                  placeholder="0"
                  aria-label={t("paidForAria")}
                  className="h-14 w-[190px] border-0 bg-transparent p-0 text-[44px] font-bold tracking-tight tabular-nums outline-none"
                />
                <span className="text-[22px] font-semibold text-[#a1a1aa]">kr</span>
              </label>
              <div className="mt-2 text-[13px] leading-snug text-[#a1a1aa]">{t("perPiece")}</div>
              <label className="mt-4 flex h-14 items-center justify-between gap-3 border-y border-[#2a2a2f]">
                <span className="text-base font-semibold">{t("boughtOn")}</span>
                <input
                  type="date"
                  value={dateValue}
                  max={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  aria-label={t("boughtOn")}
                  className="h-11 min-w-[150px] rounded-xl bg-white/[0.06] px-3 text-right text-[15px] font-semibold tabular-nums text-[#fafafa] outline-none [color-scheme:dark]"
                />
              </label>
              {!dateValue && addedText && <div className="mt-2 text-[13px] leading-snug text-[#a1a1aa]">{t("addedOn", { date: addedText })}</div>}
              <button type="button" onClick={() => setSubOpen(false)} className="mt-[18px] h-[52px] w-full rounded-full bg-[#fafafa] text-base font-semibold text-[#0a0a0b]">
                {tp("close")}
              </button>
            </div>
          )}
          {active && sub === "grade" && (
            <div>
              <div className="mt-1.5 text-[13px] text-[#a1a1aa]">{t("company")}</div>
              <WordRow
                options={[{ value: "", label: t("ungraded") }, ...COLLECTION_GRADING_ISSUERS.map((c) => ({ value: c as string, label: c as string }))]}
                value={active.gradingCompany}
                onPick={(company) => {
                  if (!company) return patch({ gradingCompany: "", grade: "" });
                  const grades = gradesForCollectionIssuer(company);
                  patch({ gradingCompany: company, grade: grades.includes(active.grade) ? active.grade : grades[0] });
                }}
              />
              {active.gradingCompany && (
                <>
                  <div className="mt-2.5 text-[13px] text-[#a1a1aa]">{t("grade")}</div>
                  <WordRow options={gradesForCollectionIssuer(active.gradingCompany).map((g) => ({ value: g, label: g }))} value={active.grade} onPick={(grade) => patch({ grade })} />
                </>
              )}
              <button type="button" onClick={() => setSubOpen(false)} className="mt-[18px] h-[52px] w-full rounded-full bg-[#fafafa] text-base font-semibold text-[#0a0a0b]">
                {tp("close")}
              </button>
            </div>
          )}
        </V2Sheet>
      </div>
    </>
  );
}
