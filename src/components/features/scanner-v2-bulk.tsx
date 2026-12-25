"use client";

/**
 * FLERA KORT I NYA SKANNERN — prototypens F-E (ägarens val 2026-11-28), på riktiga skanningar:
 *   1. bilden FRYSER (stillbilden av ögonblicket) och korten tänds ett i taget (turkos kant)
 *   2. varje kort får sin bild och sin PRISLAPP i samma stund som det är identifierat
 *   3. när alla är klara lyfts det DYRASTE kortet fram och förstoras, med sin egen lapp; de andra tonas ned
 *   4. korten landar ett i taget på högen i panelen (det dyraste sist) och panelens rad säger "Hittade N kort"
 *
 * ⛔ LAPPARNA KOMMER PER KORT, INTE I EN GEMENSAM FAS (2026-11-28): de flesta bulk-kort avgörs av ett ANDRA
 * anrop (motorn), ett par sekunder efter det första svaret. Första bygget väntade på att alla var klara och
 * stod med bara kanter i sex sekunder — ägaren: "doesn't do the animation". Nu händer något hela tiden.
 * ⛔ Bilden fryser därför att korten ritas där de LÅG när bilden togs; mot en levande kamera glider de isär
 * så fort handen rör sig. Skannersidan räknar om varje korts ruta från bildens pixlar till skärmen (samma
 * object-cover-matte som videon) och skickar in dem som `run`.
 * ⛔ Den här komponenten äger landningen för sina kort (`onLanded`) — `ScanHitMoments` får samma id:n som
 * `skipIds` och rör dem inte, annars landar de innan animationen hunnit börja.
 * ⛔ Ingen ruta/skylt under det dyraste kortet (ägaren: "I don't like the box") — värdet står på kortets lapp.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SCAN_HIT_ORE, scanPrice, type V2Scan } from "@/components/features/scanner-v2";

type Rect = { left: number; top: number; width: number; height: number };

export interface BulkRun {
  key: number;
  /** `rect` = upptäcktens ruta; `quad` = kortets fyra hörn (TL, TR, BR, BL) på skärmen när de hittades. */
  cards: Array<{ id: string; rect: Rect; quad?: [number, number][] }>;
  /** Stillbilden av ögonblicket och ytan den ska täcka (videons ruta). */
  still?: string;
  box?: Rect;
}

type Phase = "scan" | "best" | "fly";

/**
 * KANTEN SKA SITTA TÄTT RUNT KORTET (ägaren 2026-11-28). Upptäcktens ruta är en rak låda runt en fläck — ett
 * kort som ligger lite snett får luft i hörnen. Kortets fyra hörn finns redan (kvadraten som rätar upp kortet
 * för avtrycket); ur dem tas kortets mitt, bredd, höjd och lutning. Orimliga hörn ⇒ lådan som förut.
 */
export function fitCard(rect: Rect, quad?: [number, number][]): Rect & { angle: number } {
  const plain = { ...rect, angle: 0 };
  if (!quad || quad.length !== 4) return plain;
  const [tl, tr, br, bl] = quad;
  const d = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const width = (d(tl, tr) + d(bl, br)) / 2;
  const height = (d(tl, bl) + d(tr, br)) / 2;
  const cx = (tl[0] + tr[0] + br[0] + bl[0]) / 4;
  const cy = (tl[1] + tr[1] + br[1] + bl[1]) / 4;
  const angle = (Math.atan2(tr[1] - tl[1] + br[1] - bl[1], tr[0] - tl[0] + br[0] - bl[0]) * 180) / Math.PI;
  const area = (width * height) / Math.max(1, rect.width * rect.height);
  const inside = cx > rect.left && cx < rect.left + rect.width && cy > rect.top && cy < rect.top + rect.height;
  if (!(width > 8 && height > width && area > 0.45 && area < 1.2 && inside && Math.abs(angle) < 40)) return plain;
  return { left: cx - width / 2, top: cy - height / 2, width, height, angle };
}

/** Längsta väntan på att alla kort ska bli klara innan animationen går vidare med det som finns. */
const SCAN_CAP_MS = 9000;

export function ScanBulkMoment(props: {
  run: BulkRun | null;
  scans: V2Scan[];
  pileRef: RefObject<HTMLElement | null>;
  onLanded: (id: string) => void;
  /** Hela omgången är klar (alla kort har landat eller fallit bort). */
  onDone: (key: number) => void;
}) {
  const { run, scans } = props;
  const [phase, setPhase] = useState<Phase>("scan");
  const els = useRef(new Map<string, HTMLDivElement>());
  const cb = useRef(props);
  cb.current = props;

  const byId = new Map(scans.map((s) => [s.id, s]));
  const cards = run ? run.cards.map((c) => ({ id: c.id, rect: fitCard(c.rect, c.quad), scan: byId.get(c.id) ?? null })) : [];
  const resolved = run != null && cards.every((c) => !c.scan || c.scan.status !== "identifying");
  const valueOf = (s: V2Scan | null) => (s && s.status === "matched" ? (s.match?.estimatedValue ?? 0) : -1);
  let best: string | null = null;
  for (const c of cards) if (valueOf(c.scan) > 0 && (best == null || valueOf(c.scan) > valueOf(byId.get(best) ?? null))) best = c.id;

  const runKey = run?.key ?? 0;
  useEffect(() => {
    setPhase("scan");
  }, [runKey]);

  const bestRef = useRef<string | null>(null);
  bestRef.current = best;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;

  // Alla kort klara ⇒ en kort paus så sista lappen hinner synas, sedan det dyraste. Taket räknas från start.
  const startedAt = useRef(0);
  useEffect(() => {
    startedAt.current = Date.now();
  }, [runKey]);
  useEffect(() => {
    if (!run || phase !== "scan") return;
    const n = run.cards.length;
    const minShow = 450 + n * 100; // tänd-raden ska hinna gå klart
    const since = Date.now() - startedAt.current;
    const wait = resolved ? Math.max(700, minShow - since) : Math.max(0, SCAN_CAP_MS - since);
    const t = window.setTimeout(() => setPhase("best"), wait);
    return () => window.clearTimeout(t);
  }, [run, runKey, phase, resolved]);

  useEffect(() => {
    if (!run || phase !== "best") return;
    const id = bestRef.current;
    const el = id ? els.current.get(id) : undefined;
    const card = id ? cardsRef.current.find((c) => c.id === id) : undefined;
    if (el && card && typeof el.animate === "function") {
      // Mitten av ytan över panelen; kortet blir ~176 px brett som i prototypen.
      const cx = window.innerWidth / 2;
      const cy = Math.min(window.innerHeight * 0.36, 330);
      const s = Math.min(3, Math.max(1.2, 176 / card.rect.width));
      const dx = cx - (card.rect.left + card.rect.width / 2);
      const dy = cy - (card.rect.top + card.rect.height / 2);
      el.dataset.lift = `translate(${dx}px, ${dy}px) scale(${s})`;
      el.animate([{ transform: "none" }, { transform: el.dataset.lift }], { duration: 600, easing: "cubic-bezier(.3,1.25,.5,1)", fill: "forwards" });
    }
    const t = window.setTimeout(() => setPhase("fly"), id ? 1900 : 300);
    return () => window.clearTimeout(t);
  }, [run, runKey, phase]);

  useEffect(() => {
    if (!run || phase !== "fly") return;
    const pile = cb.current.pileRef.current?.getBoundingClientRect();
    const timers: number[] = [];
    const bestId = bestRef.current;
    const all = cardsRef.current;
    const order = [...all.filter((c) => c.id !== bestId), ...all.filter((c) => c.id === bestId)];
    let k = 0;
    for (const c of order) {
      const scan = c.scan;
      const lands = scan != null && (scan.status === "matched" || scan.status === "choose");
      const el = els.current.get(c.id);
      const delay = c.id === bestId ? k * 80 + 180 : k * 80;
      if (c.id !== bestId) k++;
      timers.push(
        window.setTimeout(() => {
          if (el && typeof el.animate === "function") {
            const from = el.dataset.lift ?? "none";
            const to = pile && lands
              ? `translate(${pile.left + pile.width / 2 - (c.rect.left + c.rect.width / 2)}px, ${pile.top + pile.height / 2 - (c.rect.top + c.rect.height / 2)}px) scale(${Math.max(0.1, 40 / c.rect.width)})`
              : "scale(0.9)";
            el.animate(
              [{ transform: from, opacity: 1 }, { transform: to, opacity: 1, offset: 0.8 }, { transform: to, opacity: 0 }],
              { duration: 430, easing: "cubic-bezier(.5,0,.8,.5)", fill: "forwards" }
            );
          }
          timers.push(window.setTimeout(() => (lands ? cb.current.onLanded(c.id) : undefined), 360));
        }, delay)
      );
    }
    timers.push(window.setTimeout(() => cb.current.onDone(run.key), order.length * 80 + 800));
    return () => timers.forEach(window.clearTimeout);
  }, [run, runKey, phase]);

  if (!run) return null;
  const lifted = phase !== "scan";
  return (
    <>
      {/* Stillbilden ligger precis över videon och UNDER skannerns yta (panelen, lägena, slutaren) — korten
          flyger ned i en panel som syns. Första bygget lade den överst och gömde hela ytan (provat 11-28). */}
      {run.still && run.box && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[1]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={run.still}
            alt=""
            className={cn("absolute object-cover transition-opacity duration-500", phase === "fly" ? "opacity-0 delay-300" : "opacity-100")}
            style={{ left: run.box.left, top: run.box.top, width: run.box.width, height: run.box.height }}
          />
        </div>
      )}
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[35]">
      {cards.map((c, i) => {
        const s = c.scan;
        const value = valueOf(s);
        const isBest = lifted && c.id === best;
        const waiting = !s || s.status === "identifying";
        const face = s?.status === "matched" ? s.match?.imageUrl : null;
        const dim = lifted && best != null && !isBest;
        return (
          <div
            key={c.id}
            ref={(el) => {
              if (el) els.current.set(c.id, el);
              else els.current.delete(c.id);
            }}
            className={cn("absolute rounded-md", isBest ? "z-[2]" : "z-[1]")}
            style={{ left: c.rect.left, top: c.rect.top, width: c.rect.width, height: c.rect.height }}
          >
            {/* Kortets lutning. Det dyraste rätas upp när det lyfts (som i prototypen). */}
            <div className="absolute inset-0 transition-transform duration-500" style={{ transform: `rotate(${isBest ? 0 : c.rect.angle}deg)` }}>
            <span
              className={cn("absolute inset-0 rounded-md animate-[scanv2-lit_0.45s_ease-out_both] transition-[filter] duration-300", dim && "brightness-[0.42]")}
              style={{ animationDelay: `${250 + i * 100}ms` }}
            >
              {waiting && <span className="absolute inset-0 animate-pulse rounded-md bg-holo-cyan/15" />}
              {face && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={face} alt="" className="h-full w-full animate-[scanv2-face_0.25s_ease-out_both] rounded-md object-cover" />
              )}
            </span>
            {!waiting && s && s.status !== "nomatch" && s.status !== "error" && (
              <span className={cn("absolute inset-x-0 bottom-1 flex animate-[scanv2-chip_0.35s_ease-out_both] justify-center transition-opacity duration-200", dim && "opacity-60")}>
                <span
                  className={cn(
                    "whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-bold tabular-nums shadow-[0_6px_16px_-4px_rgba(0,0,0,0.7)]",
                    isBest ? "bg-holo-cyan text-[#04201c]" : "bg-[rgba(10,10,11,0.88)] text-ink",
                    value >= SCAN_HIT_ORE && !isBest && "text-holo-cyan"
                  )}
                >
                  {value > 0 ? scanPrice(value) : "?"}
                </span>
              </span>
            )}
            </div>
          </div>
        );
      })}
    </div>
    </>
  );
}
