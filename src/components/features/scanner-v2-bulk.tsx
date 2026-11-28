"use client";

/**
 * FLERA KORT I NYA SKANNERN — prototypens F-E (ägarens val 2026-11-28), på riktiga skanningar:
 *   1. korten i bilden tänds ett i taget (turkos kant) medan de identifieras
 *   2. när svaren kommit läggs kortets bild över varje kort och en PRISLAPP poppar upp på det
 *   3. det DYRASTE kortet lyfts fram och förstoras, med sin egen lapp; de andra tonas ned
 *   4. korten landar ett i taget på högen i panelen (det dyraste sist) och panelens rad säger "Hittade N kort"
 *
 * Korten ritas där de LIGGER i kamerabilden: skannersidan räknar om varje korts ruta från bildens pixlar till
 * skärmen (samma object-cover-matte som captureFrame) och skickar in dem som `run`.
 * ⛔ Den här komponenten äger landningen för sina kort (`onLanded`) — `ScanHitMoments` får samma id:n som
 * `skipIds` och rör dem inte, annars landar de innan animationen hunnit börja.
 * ⛔ Ingen ruta/skylt under det dyraste kortet (ägaren: "I don't like the box") — värdet står på kortets lapp.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SCAN_HIT_ORE, scanPrice, type V2Scan } from "@/components/features/scanner-v2";

export interface BulkRun {
  key: number;
  cards: Array<{ id: string; rect: { left: number; top: number; width: number; height: number } }>;
}

type Phase = "lit" | "tags" | "best" | "fly";

export function ScanBulkMoment(props: {
  run: BulkRun | null;
  scans: V2Scan[];
  pileRef: RefObject<HTMLElement>;
  onLanded: (id: string) => void;
  /** Hela omgången är klar (alla kort har landat eller fallit bort). */
  onDone: (key: number) => void;
}) {
  const { run, scans } = props;
  const [phase, setPhase] = useState<Phase>("lit");
  const els = useRef(new Map<string, HTMLDivElement>());
  const cb = useRef(props);
  cb.current = props;

  const byId = new Map(scans.map((s) => [s.id, s]));
  const cards = run ? run.cards.map((c) => ({ ...c, scan: byId.get(c.id) ?? null })) : [];
  const resolved = run != null && cards.every((c) => !c.scan || c.scan.status !== "identifying");
  const valueOf = (s: V2Scan | null) => (s && s.status === "matched" ? (s.match?.estimatedValue ?? 0) : -1);
  let best: string | null = null;
  for (const c of cards) if (valueOf(c.scan) > 0 && (best == null || valueOf(c.scan) > valueOf(byId.get(best) ?? null))) best = c.id;

  // Ny omgång ⇒ börja om.
  const runKey = run?.key ?? 0;
  useEffect(() => {
    setPhase("lit");
  }, [runKey]);

  // Svaren har kommit (eller sex sekunder gått) ⇒ lappar → dyrast → flyg.
  const bestRef = useRef<string | null>(null);
  bestRef.current = best;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  useEffect(() => {
    if (!run || phase !== "lit") return;
    const n = run.cards.length;
    const start = () => setPhase("tags");
    // Tänd-raden ska hinna gå klart även om svaret kommer direkt.
    const t = window.setTimeout(start, resolved ? Math.min(900, 250 + n * 100) : 6000);
    return () => window.clearTimeout(t);
  }, [run, runKey, phase, resolved]);

  useEffect(() => {
    if (!run || phase !== "tags") return;
    const n = run.cards.length;
    const t = window.setTimeout(() => setPhase("best"), 500 + n * 100);
    return () => window.clearTimeout(t);
  }, [run, runKey, phase]);

  useEffect(() => {
    if (!run || phase !== "best") return;
    const id = bestRef.current;
    const el = id ? els.current.get(id) : undefined;
    const card = id ? run.cards.find((c) => c.id === id) : undefined;
    let anim: Animation | undefined;
    if (el && card && typeof el.animate === "function") {
      // Mitten av ytan över panelen; kortet blir ~176 px brett som i prototypen.
      const cx = window.innerWidth / 2;
      const cy = Math.min(window.innerHeight * 0.36, 330);
      const s = Math.min(3, Math.max(1.2, 176 / card.rect.width));
      const dx = cx - (card.rect.left + card.rect.width / 2);
      const dy = cy - (card.rect.top + card.rect.height / 2);
      el.dataset.lift = `translate(${dx}px, ${dy}px) scale(${s})`;
      anim = el.animate([{ transform: "none" }, { transform: el.dataset.lift }], { duration: 600, easing: "cubic-bezier(.3,1.25,.5,1)", fill: "forwards" });
    }
    const t = window.setTimeout(() => setPhase("fly"), id ? 2100 : 500);
    return () => {
      window.clearTimeout(t);
      void anim;
    };
  }, [run, runKey, phase]);

  useEffect(() => {
    if (!run || phase !== "fly") return;
    const pile = cb.current.pileRef.current?.getBoundingClientRect();
    const timers: number[] = [];
    const bestId = bestRef.current;
    const order = [...run.cards.filter((c) => c.id !== bestId), ...run.cards.filter((c) => c.id === bestId)];
    let k = 0;
    for (const c of order) {
      const scan = cardsRef.current.find((x) => x.id === c.id)?.scan ?? null;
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
  const showFaces = phase !== "lit";
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[35]">
      {cards.map((c, i) => {
        const s = c.scan;
        const value = valueOf(s);
        const isBest = c.id === best;
        const face = showFaces && s?.status === "matched" ? s.match?.imageUrl : null;
        const dim = (phase === "best" || phase === "fly") && best != null && !isBest;
        return (
          <div
            key={c.id}
            ref={(el) => {
              if (el) els.current.set(c.id, el);
              else els.current.delete(c.id);
            }}
            className={cn("absolute rounded-md", isBest && phase !== "lit" && phase !== "tags" ? "z-[2]" : "z-[1]")}
            style={{ left: c.rect.left, top: c.rect.top, width: c.rect.width, height: c.rect.height }}
          >
            <span
              className={cn("absolute inset-0 rounded-md animate-[scanv2-lit_0.45s_ease-out_both] transition-[filter] duration-300", dim && "brightness-[0.42]")}
              style={{ animationDelay: `${250 + i * 100}ms` }}
            >
              {face && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={face} alt="" className="h-full w-full animate-[scanv2-face_0.25s_ease-out_both] rounded-md object-cover" style={{ animationDelay: `${i * 100}ms` }} />
              )}
            </span>
            {showFaces && s && s.status !== "identifying" && (
              <span
                className={cn("absolute inset-x-0 bottom-1 flex animate-[scanv2-chip_0.35s_ease-out_both] justify-center transition-opacity duration-200", dim && "opacity-60")}
                style={{ animationDelay: `${150 + i * 100}ms` }}
              >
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
        );
      })}
    </div>
  );
}
