"use client";

import type { JSX } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { captureRouteSwipeSnapshot } from "@/components/layout/route-swipe-snapshot";
import { hapticGlide, hapticTick } from "@/lib/haptics";
import { isEmailLandingRoute } from "@/lib/auth-routes";
import { hidesBottomTabs } from "@/lib/immersive-routes";
import { useCommunityV2 } from "@/lib/use-community-v2";
import { rubberBand } from "@/lib/swipe-gesture";
import { UnseenDot } from "@/components/ui/unseen-dot";
import {
  IconSearch,
  IconCardStack,
  IconCamera,
  IconMessage,
  IconMenu,
  type IconProps,
} from "@/components/ui/icons";

/**
 * MENYRADEN = "ÖN" (ägarbeslut 2026-12-01, canvasens A · Ö): en rundad glasö mitt i nederkanten.
 * Den plats man står på breddas och får sitt NAMN bredvid ikonen (turkos på en ljusare platta);
 * de andra är bara ikoner. Förut var raden fem lika breda ikoner med en platta som gled.
 *
 * `label` är nyckeln i Nav-namnrymden. Samlingen heter "Samling" i raden (sidan heter så),
 * inte "Portfölj" som den äldre nyckeln `portfolio` säger — därav den egna nyckeln.
 */
const TABS: { href: string; key: string; label: string; icon: (p: IconProps) => JSX.Element }[] = [
  { href: "/produkter", key: "explore", label: "explore", icon: IconSearch },
  { href: "/samling", key: "portfolio", label: "collection", icon: IconCardStack },
  { href: "/skanna", key: "scan", label: "scan", icon: IconCamera },
  { href: "/community", key: "community", label: "community", icon: IconMessage },
  { href: "/mer", key: "more", label: "more", icon: IconMenu },
];

/** Vilken flik ligger under fingret? Mäts mot flikarnas lägen när gesten BÖRJADE: den valda
 *  fliken är bredare än de andra, så rutorna flyttar sig medan man drar — att mäta mot de
 *  levande lägena hade fått träffgränserna att hoppa under fingret. */
function tabAt(x: number, rects: DOMRect[]): number {
  let best = 0;
  let bestDistance = Infinity;
  rects.forEach((rect, index) => {
    if (x >= rect.left && x <= rect.right) {
      best = index;
      bestDistance = -1;
    } else if (bestDistance >= 0) {
      const distance = Math.abs(x - (rect.left + rect.width / 2));
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
  });
  return best;
}

export function BottomTabs() {
  const tNav = useTranslations("Nav");
  const pathname = usePathname();
  const router = useRouter();
  const listRef = useRef<HTMLUListElement>(null);
  const gesture = useRef<{ id: number; x: number; index: number; dragging: boolean; pathname: string; rect: DOMRect; tabs: DOMRect[] } | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<{ index: number; edge: number; width: number } | null>(null);
  // Vilken flik trycket VALDE, tills rutten hunnit fram. Utan den hoppar
  // plattan tillbaka till den gamla fliken i väntan på navigeringen och byter
  // först när sidan bytts — trycket kändes då som ett ryck i fel riktning.
  const [pending, setPending] = useState<number | null>(null);
  // Forumet (community v2) är grindat tills ägaren testat — se lib/community-v2-gate.ts.
  // Fliken byter mål/etikett Community → Forum bara för den som släpps in.
  const communityV2 = useCommunityV2();
  const tabs = communityV2
    ? TABS.map((t) => (t.key === "community" ? { ...t, href: "/forum", key: "forum", label: "forum" } : t))
    : TABS;
  const activeIndex = tabs.findIndex((tab) => pathname === tab.href || pathname?.startsWith(`${tab.href}/`));
  const selectedIndex = preview?.index ?? pending ?? activeIndex;

  function cancelGlide() {
    if (gesture.current) suppressClick.current = true;
    gesture.current = null;
    setPreview(null);
  }

  useEffect(() => {
    // En snabb ny touch kan börja innan föregående navigerings effekt körs.
    // Avbryt bara gester som faktiskt började på den gamla sidan.
    if (gesture.current && gesture.current.pathname !== pathname) cancelGlide();
    // Rutten har landat (eller omdirigerats) — låt den riktiga fliken styra igen.
    setPending(null);
  }, [pathname]);

  function moveGlide(event: PointerEvent<HTMLUListElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    if (!current.dragging && Math.abs(event.clientX - current.x) < 6) return;
    current.dragging = true;
    suppressClick.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Mät mot den stilla ramen, aldrig den töjda ytan: annars flyttar draget
    // sina egna träffgränser och valet börjar darra vid ändarna.
    const rect = current.rect;
    if (event.clientY < rect.top - 24 || event.clientY > rect.bottom + 24 ||
        event.clientX < rect.left - 24 || event.clientX > rect.right + 24) {
      setPreview(null);
      return;
    }
    const overshoot = event.clientX < rect.left ? event.clientX - rect.left
      : event.clientX > rect.right ? event.clientX - rect.right : 0;
    const edge = Math.max(-12, Math.min(12, rubberBand(overshoot)));
    const index = tabAt(event.clientX, current.tabs);
    if (index !== current.index) hapticGlide();
    current.index = index;
    setPreview({ index, edge, width: rect.width });
  }
  // Tab-baren visas alltid (in- som utloggad) — den är appens primära navigering.
  // Skyddade tabbar (Samling/Skanna) skickar utloggade till login via middleware.

  // iOS-tangentbordet flyttar position:fixed-element när det öppnas → göm tab-baren
  // medan tangentbordet är uppe. visualViewport krymper när tangentbordet visas
  // (mer pålitligt än focus-event i WebView:en).
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => setKeyboard(window.innerHeight - vv.height > 120);
    vv.addEventListener("resize", onResize);
    onResize();
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (keyboard) cancelGlide();
  }, [keyboard]);

  if (keyboard) return null;
  // Återställ lösenord / verifiera e-post nås via e-postlänk i Safari (inte appen)
  // → visa ingen app-navigering, den lockar bara användaren att browsa webben.
  if (isEmailLandingRoute(pathname)) return null;
  // Inne i ett samtal / en tråd äger innehållet hela skärmen — se lib/immersive-routes.ts.
  if (hidesBottomTabs(pathname)) return null;
  // Auth/onboarding: VISA tab-baren (så man kan tabba vidare även från login) men
  // UTAN klarerings-spacern — den fixerade login-sidan (h-[100dvh]) scrollar annars.
  const noSpacer = ["/logga-in", "/registrera", "/glomt-losenord", "/aterstall-losenord", "/verifiera", "/onboarding"];
  const hideSpacer = noSpacer.some((p) => pathname === p || pathname?.startsWith(`${p}/`));
  return (
    <>
      {/* Klarering: fixed nav överlappar sidans botten — denna spacer ger
          scroll-utrymme så sista innehållet inte göms (ersätter layoutens pb-20). */}
      {!hideSpacer && <div aria-hidden className="h-[var(--bottom-tabs-space)] lg:hidden" />}
      {/* Höljet spänner över hela bredden men släpper igenom tryck: ön i mitten är bara så
          bred som sitt innehåll, och sidan bredvid den ska gå att trycka på. */}
      <nav
        aria-label="Huvudnavigering"
        // Samlingens väljläge döljer raden (html[data-hide-bottom-tabs], globals.css) — åtgärderna tar dess plats.
        data-bottom-tabs
        className="pointer-events-none fixed inset-x-0 bottom-[calc(0.5rem_+_env(safe-area-inset-bottom))] z-40 flex h-14 justify-center px-2.5 lg:hidden"
      >
      <ul
        ref={listRef}
        data-drag-surface
        className={cn(
          "pointer-events-auto relative flex h-full max-w-full touch-none select-none items-center gap-0.5 rounded-full border border-ink/20 bg-surface/70 p-1.5 shadow-lg shadow-surface/60 backdrop-blur-2xl backdrop-saturate-150 transition-transform duration-500 ease-spring motion-reduce:!transform-none motion-reduce:transition-none [-webkit-touch-callout:none]",
          preview && "duration-75 ease-out"
        )}
        style={{ transform: preview
          ? `translateX(${preview.edge / 2}px) scaleX(${1 + Math.abs(preview.edge) / preview.width}) scaleY(${1.06 - Math.abs(preview.edge) / 400})`
          : "translateX(0px) scaleX(1) scaleY(1)" }}
        onPointerDown={(event) => {
          if (!event.isPrimary) { cancelGlide(); return; }
          if (event.button !== 0) return;
          suppressClick.current = false;
          const list = listRef.current!;
          const rect = list.getBoundingClientRect();
          const tabRects = Array.from(list.querySelectorAll<HTMLElement>("[data-tab]"), (el) => el.getBoundingClientRect());
          const index = tabAt(event.clientX, tabRects);
          // ⛔ Valet flyttas INTE av att man sätter ner fingret: det ska byta
          // vid SLÄPPET. Draget tar över först när fingret rört sig (moveGlide).
          const start = pending ?? (activeIndex >= 0 ? activeIndex : index);
          gesture.current = { id: event.pointerId, x: event.clientX, index: start, dragging: false, pathname, rect, tabs: tabRects };
          setPreview({ index: start, edge: 0, width: rect.width });
        }}
        onPointerMove={moveGlide}
        onPointerUp={(event) => {
          const current = gesture.current;
          if (!current || current.id !== event.pointerId) return;
          // Navigera först vid släpp: annars kan en passage över Skanna starta
          // kameran och skyddade flikar skicka gästen till inloggningen mitt i draget.
          const rect = current.rect;
          const inside = event.clientY >= rect.top - 24 && event.clientY <= rect.bottom + 24 &&
            event.clientX >= rect.left - 24 && event.clientX <= rect.right + 24;
          if (inside && (current.dragging || event.pointerType === "touch")) {
            // Efter ett drag kan webbläsaren utelämna nästa syntetiska click.
            // Touch väljer därför på pointerup; undertryck ett eventuellt click
            // så samma tryck inte ger två navigeringar eller två haptik-tick.
            suppressClick.current = true;
            const index = tabAt(event.clientX, current.tabs);
            if (index !== activeIndex) {
              if (!current.dragging) hapticTick();
              setPending(index);
              captureRouteSwipeSnapshot(tabs[index].href);
              router.push(tabs[index].href);
            }
          }
          gesture.current = null;
          setPreview(null);
        }}
        onPointerCancel={cancelGlide}
        onLostPointerCapture={(event) => {
          // Touch börjar med implicit capture på ikonen/länken. När raden tar
          // över bubblar barnets lost-event hit; det får inte avbryta draget.
          if (event.target === event.currentTarget) cancelGlide();
        }}
        onDragStart={(event) => event.preventDefault()}
        onContextMenu={(event) => { if (gesture.current) event.preventDefault(); }}
        onClickCapture={(event) => {
          // Webbläsaren skickar även click efter ett drag. Låt inte ursprungs-
          // länken navigera en andra gång; tangentbordets click ska fungera.
          if (suppressClick.current && event.detail !== 0) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {tabs.map((t, index) => {
          const active = pathname === t.href || pathname?.startsWith(`${t.href}/`);
          const highlighted = index === selectedIndex;
          const label = tNav(t.label);
          return (
            <li key={t.href} data-tab className="min-w-0">
              <Link
                href={t.href}
                data-tour={`tab-${t.key}`}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                // Taktil kvittens på flikbytet. ⛔ BARA när fliken FAKTISKT
                // byts: ett tryck på den flik man redan står på navigerar
                // ingenstans, och en vibration då läser som att något hände.
                // Ligger på onClick (inte pointerdown) så en avbruten gest —
                // finger som glider bort från fliken — inte vibrerar.
                onClick={() => {
                  if (active) return;
                  hapticTick();
                  setPending(index);
                }}
                className={cn(
                  // Den valda platsen: ljusare platta, luft runt om och namnet bredvid ikonen.
                  // Bredden växer med namnet (max-width nedan) — plattan följer av sig själv.
                  "group flex h-11 min-w-[2.75rem] items-center justify-center rounded-full transition-[background-color,color,padding,gap] duration-300 ease-out-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-holo-cyan motion-reduce:transition-none",
                  highlighted ? "gap-2 bg-ink/15 px-4 text-holo-cyan" : "gap-0 px-0 text-ink-muted hover:text-ink"
                )}
              >
                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
                  <t.icon
                    size={24}
                    className={cn(
                      "shrink-0 transition-transform duration-150 group-active:scale-90",
                      active && !preview && "motion-safe:animate-tab-pop"
                    )}
                  />
                  {(t.key === "community" || t.key === "forum") && <UnseenDot section="community" className="right-0.5 top-0.5" />}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    "overflow-hidden whitespace-nowrap text-sm font-semibold transition-[max-width,opacity] duration-300 ease-out-soft motion-reduce:transition-none",
                    highlighted ? "max-w-[7rem] opacity-100" : "max-w-0 opacity-0"
                  )}
                >
                  {label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      </nav>
    </>
  );
}
