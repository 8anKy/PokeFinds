"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getSharedSession } from "@/lib/client-session";
import { useRouter } from "@/i18n/navigation";
import { hasAuthHint } from "@/lib/auth-hint";
import { setProductWatched } from "@/lib/watched-products";
import { openPaywallOrNavigate } from "@/lib/paywall";
import { FREE_RESTOCK_ALERT_LIMIT_CODE, promptChannelsAfterWatch } from "@/lib/watch-alert-followup";
import {
  FreeWatchIntroSheet,
  freeWatchIntroSeen,
  markFreeWatchIntroSeen,
} from "@/components/features/free-watch-intro-sheet";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { IconBell, IconBellFilled } from "@/components/ui/icons";
import { DiscordRestockTip } from "@/components/features/discord-restock-tip";
import {
  CollectionQuickAddPopover,
  variantOptionsOf,
  type QuickAddDraft,
  type QuickAddMeta,
} from "@/components/features/collection-quick-add-popover";
import { useAddToCollection } from "@/components/features/use-add-to-collection";
import type { ConditionPriceTable } from "@/lib/condition-prices";
import {
  ProductWatchSheet,
  type ProductWatchInput,
  type ProductWatchState,
} from "@/components/features/product-watch-sheet";

export interface ProductActionsProps {
  productId: string;
  /** Tilläggsarket hämtar släppdatum + graderade affärer på slugen. */
  slug?: string;
  title: string;
  /** Kort (inte förseglat) ⇒ tilläggsarket erbjuder gradering. */
  gradeable?: boolean;
  imageUrl?: string | null;
  /** Produktens tryckning (`null` = vanlig) — förval i tilläggsarkets tryckningsval. */
  variantLabel?: string | null;
  /** Rubrikpriset (öre) — NM-raden i arket när skickpriser saknas. */
  headlinePrice?: number | null;
  /** Pris per skick för produkten (lib/condition-prices.ts). */
  conditionPrices?: ConditionPriceTable | null;
  /** Andra tryckningar av samma kort (detail-payloadens `variants`). */
  variants?: {
    id?: string;
    slug: string;
    label: string | null;
    lowestPrice: number | null;
    conditionPrices?: ConditionPriceTable | null;
  }[];
}

type ActionKey = "watch" | "collection";

/**
 * KORTVYNS TVÅ PILLAR (KV-E10, ägarbeslut 2026-12-01): lika breda, 52 px höga, helt
 * rundade. Bred skärm: 48 px och så breda som innehållet kräver.
 *   · Bevaka = glaspill med klocka; bevakas produkten blir kant, text och klocka turkosa
 *     ("Bevakar") — turkos betyder valt/på.
 *   · Lägg till i samling = sidans ENDA vita knapp.
 */
const ACTION_CLASS =
  "h-[52px] w-full gap-2 whitespace-nowrap rounded-full px-3 text-[15px] font-semibold lg:h-12 lg:w-auto lg:min-w-[190px] lg:px-7";
const WATCH_CLASS = "border-white/[0.12] bg-surface-overlay/70 text-ink hover:bg-surface-overlay active:bg-surface-overlay";
const WATCH_ON_CLASS = "border-holo-cyan/50 text-holo-cyan";
const ADD_CLASS = "border-transparent bg-ink text-surface hover:bg-ink/90 active:bg-ink/80";

/** Raden som /api/watchlist ger tillbaka — bara det arket behöver. */
interface WatchlistRow {
  id: string;
  priceAlert: boolean;
  restockAlert: boolean;
  targetPrice: number | null;
  product?: { id?: string };
}

function toState(row: WatchlistRow): ProductWatchState {
  return {
    id: row.id,
    priceAlert: row.priceAlert,
    restockAlert: row.restockAlert,
    targetPrice: row.targetPrice ?? null,
  };
}

/**
 * Produktsidans två knappar: BEVAKA och LÄGG TILL I SAMLING — lika breda, en rad
 * (hjälte-vyns regel, CLAUDE.md). Bevaka öppnar ett ark där prisfall + restock
 * väljs ihop och kan ändras/tas bort senare från samma knapp ("Bevakas").
 * Varför ett ark och inte två knappar: se product-watch-sheet.tsx.
 */
export function ProductActions({
  productId,
  slug,
  title,
  gradeable = false,
  imageUrl,
  variantLabel = null,
  headlinePrice = null,
  conditionPrices = null,
  variants = [],
}: ProductActionsProps) {
  const t = useTranslations("Detail");
  const tw = useTranslations("Watch");
  const [loading, setLoading] = useState<ActionKey | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  /** Null = bevakas inte (eller okänt/utloggad). */
  const [watch, setWatch] = useState<ProductWatchState | null>(null);
  // Bevakning skapad HÄR OCH NU (inte "bevakas sedan tidigare") → Discord-tipset.
  // ⛔ Grinda den aldrig på `watch`: då hade skylten suttit kvar på varje besök
  // hos varje bevakad produkt, vilket är tjat och inte ett tips.
  const [justWatched, setJustWatched] = useState(false);
  // null = okänt (utloggad/laddar) → behandlas som Pro i arket; false = gratiskonto
  // (larm avfyras aldrig → raderna låses, produkten sparas utan larmflaggor).
  const [isPro, setIsPro] = useState<boolean | null>(null);
  const { toast } = useToast();
  const router = useRouter();
  const add = useAddToCollection();

  // Läs plan klient-sida (produktsidan ISR-cachas → ingen server-auth). Bara om
  // fo_auth-cookien finns, så utloggade aldrig träffar /api/auth/session.
  useEffect(() => {
    if (!hasAuthHint()) return;
    void getSharedSession().then((s) => setIsPro(!!s?.user?.isPro));
  }, []);

  // Bevakas produkten redan, och med vilka val? Rå fetch (inte apiFetch) så en
  // utloggad besökare inte slängs till login av 401 på denna passiva koll.
  useEffect(() => {
    // Samma grind som plan-läsningen ovan: utan den blev det en garanterad
    // Neon-väckning per produktvisning för varje inloggad besökare (401:an är
    // gratis för utloggade, men den inloggade vägen träffar databasen).
    if (!hasAuthHint()) return;
    let cancelled = false;
    fetch("/api/watchlist", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: WatchlistRow[] } | null) => {
        if (cancelled || !d?.items) return;
        const row = d.items.find((it) => it.product?.id === productId);
        setWatch(row ? toState(row) : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const [introOpen, setIntroOpen] = useState(false);

  function openWatch() {
    if (!hasAuthHint()) {
      router.push("/logga-in");
      return;
    }
    // Gratiskontots första Bevaka-tryck på enheten → "Så funkar bevakningar" först
    // (samma ark som klockan i rutnätet), sedan larmarket.
    if (isPro === false && !watch && !freeWatchIntroSeen()) {
      markFreeWatchIntroSeen();
      setIntroOpen(true);
      return;
    }
    setSheetOpen(true);
  }

  async function saveWatch(input: ProductWatchInput) {
    const existing = watch;
    setLoading("watch");
    try {
      const res = existing
        ? await fetch(`/api/watchlist/${encodeURIComponent(existing.id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              priceAlert: input.priceAlert,
              restockAlert: input.restockAlert,
              targetPrice: input.targetPrice,
            }),
          })
        : await fetch("/api/watchlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              productId,
              priceAlert: input.priceAlert,
              restockAlert: input.restockAlert,
              ...(input.targetPrice != null ? { targetPrice: input.targetPrice } : {}),
            }),
          });
      if (res.status === 401) {
        router.push("/logga-in");
        return;
      }
      // Servern svarar med svenska felmeddelanden → visa ALDRIG data.error rått
      // (läcker svenska i EN-läget). Varje status får sin egen lokaliserade text.
      if (res.status === 409) {
        // Raden fanns redan (skapad i en annan flik) — knappen visade fel läge.
        toast({ title: t("alreadyWatching"), description: t("alreadyWatchingDesc") });
        setSheetOpen(false);
        return;
      }
      if (res.status === 403) {
        // Två 403: gratiskontots BEVAKNINGSTAK (5 st, bara vid ny rad) och
        // gratiskontots ENDA RESTOCK-LARM (koden, vid PATCH) — det senare är
        // paywallens ögonblick, inte ett fel.
        const body = (await res.json().catch(() => null)) as { code?: string } | null;
        if (body?.code === FREE_RESTOCK_ALERT_LIMIT_CODE) {
          setSheetOpen(false);
          toast({ title: tw("freeAlertLimit"), description: tw("freeAlertLimitDesc") });
          openPaywallOrNavigate(router, { source: "free-restock-limit" });
          return;
        }
        if (!existing) {
          toast({ title: tw("limitReached"), description: tw("limitReachedDesc"), variant: "error" });
          return;
        }
      }
      if (!res.ok) {
        toast({ title: t("actionFailed"), description: t("tryAgain"), variant: "error" });
        return;
      }
      const row = (await res.json()) as WatchlistRow & { restockAlertDenied?: boolean };
      setWatch(toState(row));
      // Den delade cachen (klockorna i rutnäten) måste följa med.
      setProductWatched(productId, true);
      setSheetOpen(false);
      if (row.restockAlertDenied) {
        // Sparad UTAN larm: gratiskontots enda restock-larm sitter på en annan
        // bevakning. Paywall-arket, inte ett fel.
        toast({ title: tw("freeAlertLimit"), description: tw("freeAlertLimitDesc") });
        openPaywallOrNavigate(router, { source: "free-restock-limit" });
      } else {
        toast({ title: existing ? t("watchUpdated") : t("watchCreated"), variant: "success" });
        if (row.restockAlert) {
          void promptChannelsAfterWatch().then((r) => {
            if (r === "email-off") toast({ title: tw("emailOffTitle"), description: tw("emailOffDesc") });
          });
        }
      }
      if (!existing) setJustWatched(true);
    } catch {
      toast({ title: t("tryAgain"), variant: "error" });
    } finally {
      setLoading(null);
    }
  }

  /** Sluta bevaka — nycklad på produkt, som klockan i produktkortet. */
  async function removeWatch() {
    setLoading("watch");
    try {
      const res = await fetch(`/api/watchlist?productId=${encodeURIComponent(productId)}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        router.push("/logga-in");
        return;
      }
      // 404 = raden fanns inte (borttagen i en annan flik) → knappen visade fel
      // läge, inte ett fel att larma om. Rätta läget i stället.
      if (!res.ok && res.status !== 404) {
        toast({ title: t("actionFailed"), description: t("tryAgain"), variant: "error" });
        return;
      }
      setWatch(null);
      setJustWatched(false);
      setProductWatched(productId, false);
      setSheetOpen(false);
      toast({ title: t("watchRemoved"), variant: "success" });
    } catch {
      toast({ title: t("tryAgain"), variant: "error" });
    } finally {
      setLoading(null);
    }
  }

  function openCollection() {
    if (!hasAuthHint()) {
      router.push("/logga-in");
      return;
    }
    setCollectionOpen(true);
  }

  /** Samma ark som långtrycket på "+" i rutnätet: antal + valfritt inköpspris. */
  async function saveCollection(draft: QuickAddDraft, meta: QuickAddMeta) {
    setCollectionOpen(false);
    setLoading("collection");
    await add({ productId, draft, meta, title, imageUrl });
    setLoading(null);
  }

  return (
    <>
      {/* Två lika breda pillar (52 px — tumvänliga). Bred skärm: en rad, innehållsbredd. */}
      <div className="grid grid-cols-2 gap-2.5 lg:flex lg:flex-wrap lg:items-center lg:gap-3">
        <Button
          data-tour="watch-button"
          variant="secondary"
          loading={loading === "watch"}
          onClick={openWatch}
          className={cn(ACTION_CLASS, WATCH_CLASS, watch && WATCH_ON_CLASS)}
          aria-pressed={watch !== null}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
        >
          {/* Tillståndet bärs av glyfen (ifylld = bevakas) OCH ordet — samma
              språk som klockan i produktkortet. */}
          {watch ? <IconBellFilled size={20} /> : <IconBell size={20} />}
          {watch ? t("watching") : t("watchCta")}
        </Button>
        <Button
          variant="secondary"
          className={cn(ACTION_CLASS, ADD_CLASS)}
          loading={loading === "collection"}
          onClick={openCollection}
          aria-haspopup="dialog"
          aria-expanded={collectionOpen}
        >
          {t("addToCollection")}
        </Button>
      </div>

      {/* Skylten, i det ögonblick bevakningen just skapades. Ligger UTANFÖR
          knappraden så den blir en egen rad i stället för ett till "chip".
          ⛔ BARA gratiskontot (ägarbeslut 2026-10-18): "ännu snabbare" till någon som
          betalar för de snabbaste larmen säger att det de köpt inte räcker. */}
      {justWatched && isPro === false && <DiscordRestockTip />}

      <FreeWatchIntroSheet
        open={introOpen}
        onClose={() => setIntroOpen(false)}
        onContinue={() => {
          setIntroOpen(false);
          setSheetOpen(true);
        }}
      />
      <ProductWatchSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        productTitle={title}
        current={watch}
        isPro={isPro !== false}
        saving={loading === "watch"}
        onSave={(input) => void saveWatch(input)}
        onRemove={() => void removeWatch()}
      />

      {/* Samma bottenark som långtrycket på "+" i rutnäten (ägarbeslut 2026-09-06):
          antal med stegknappar + valfritt inköpspris, i stället för en dialog med
          ett siffer-fält. Ett ark för samlingen, ett för bevakningen — samma form. */}
      <CollectionQuickAddPopover
        open={collectionOpen}
        onClose={() => setCollectionOpen(false)}
        onConfirm={(draft, meta) => void saveCollection(draft, meta)}
        product={{ id: productId, slug, title, imageUrl }}
        gradeable={gradeable}
        variantOptions={variantOptionsOf(
          productId,
          variantLabel,
          headlinePrice,
          gradeable ? conditionPrices : null,
          gradeable ? variants : [],
          slug
        )}
        saving={loading === "collection"}
        panelClassName="sm:mx-auto sm:max-w-md"
      />
    </>
  );
}
