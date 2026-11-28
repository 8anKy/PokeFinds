"use client";

/**
 * PRO-ARKET OCH KONTOARKET I NYA SKANNERN (ägarens val på canvas 2026-11-28: "P-B · Dina kort först" och
 * kontoarket för den som inte är inloggad). Samma ark som resten av nya skannern (`V2Sheet`: glider upp och
 * ned i samma takt, dras ned för att stängas), i stället för det gamla paywall-arket med holo-kortet.
 *
 * Uppifrån: högen med de kort man skannat + en rad om gratiskvoten · rubriken · en mening om vad som ingår ·
 * planvalet som två ORD med priset bredvid · köpknappen · villkorsraden · länkarna · "Inte nu".
 *
 * ⛔ Det här är INTE en andra paywall (samma regel som paywall-sheet.tsx): köpknappen är samma `UpgradeButton`,
 * priserna kommer ur samma `useProPlans`, knapptext och villkorsrad ur samma `usePlanCopy` (Apple 3.1.2: pris,
 * period och förnyelse vid knappen), restock-ledet följer pausflaggan och de legala länkarna står kvar.
 * ⛔ Raden vid högen säger vad GRATISPLANEN ger och hur mycket som är kvar — aldrig "du har skannat N": kvoten
 * räknar även enhetens skanningar, så talet är inte kontots eget (se ScanLimitSheet i skannersidan).
 * ⛔ Kontoarket har ingen prislapp: den utan konto har inte sett produkten än.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { V2Sheet } from "@/components/features/scanner-v2-chrome";
import { UpgradeButton } from "@/components/features/upgrade-button";
import { usePlanCopy, useProPlans } from "@/components/features/pro-plan-picker";
import type { PaywallScannerPreview } from "@/lib/paywall";
import type { ProPlanChoice } from "@/lib/pro-plans";
import { restockAlertsPausedClient } from "@/lib/restock-alerts-pause";

const PILE = ["rotate(-9deg)", "rotate(5deg)", "rotate(-1deg)"];

function Pile({ images, big, small }: { images: string[]; big: string; small: string }) {
  const shown = images.slice(-3);
  return (
    <div className="mb-3.5 flex items-center gap-4">
      {shown.length > 0 && (
        <div aria-hidden="true" className="relative h-[104px] shrink-0" style={{ width: 66 + (shown.length - 1) * 30 + 22 }}>
          {shown.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${src}:${i}`}
              src={src}
              alt=""
              className="absolute top-1.5 h-[92px] w-[66px] rounded-[5px] object-cover shadow-[0_6px_14px_rgba(0,0,0,0.6)]"
              style={{ left: 12 + i * 30, transform: PILE[PILE.length - shown.length + i] }}
            />
          ))}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-[3px]">
        <span className="text-[26px] font-bold leading-tight tracking-tight tabular-nums">{big}</span>
        <span className="text-sm text-ink-muted">{small}</span>
      </div>
    </div>
  );
}

export function ScannerProSheet(props: {
  variant: "pro" | "signup";
  preview: PaywallScannerPreview;
  webCheckout: boolean;
  webYearPlan: boolean;
  /** Värden håller på att stänga arket (det glider ned innan det avmonteras). */
  closing: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Paywall");
  // Arket monteras stängt och öppnas en bildruta senare — det är övergången som gör att det GLIDER upp.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const open = shown && !props.closing;
  return (
    <div className="fixed inset-0 z-[70] text-ink" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <V2Sheet open={open} title={props.variant === "signup" ? t("signupTitle") : t("title")} closeLabel={t("close")} onClose={props.onClose} hideTitle>
        {props.variant === "signup" ? <SignupBody {...props} /> : <ProBody {...props} />}
      </V2Sheet>
    </div>
  );
}

function ProBody({ preview, webCheckout, webYearPlan, onClose }: Parameters<typeof ScannerProSheet>[0]) {
  const t = useTranslations("Paywall");
  const tp = useTranslations("Pricing");
  const plans = useProPlans(webCheckout && webYearPlan);
  const [choice, setChoice] = useState<ProPlanChoice>("year");
  // Ingen 12-månadersplan (gammal app, butiken svarar inte, Stripe-priset saknas) ⇒ månad.
  const effective: ProPlanChoice = plans.year ? choice : "month";
  const { cta, note } = usePlanCopy(plans, effective);
  const out = preview.remaining <= 0;
  const view = effective === "year" && plans.year ? plans.year : plans.month;
  const priceBig = view ? (view.per === "year" ? t("perYear", { price: view.price }) : t("perMonth", { price: view.price })) : null;
  const priceSub =
    effective === "year" && plans.year
      ? plans.year.trialDays
        ? t("v2TrialFirst", { days: plans.year.trialDays })
        : plans.year.kind === "annual" && plans.year.secondary
          ? t("annualEquivalent", { price: plans.year.secondary })
          : null
      : t("v2NoCommit");
  const word = (key: ProPlanChoice, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={effective === key}
      onClick={() => setChoice(key)}
      className={cn("flex h-11 items-center text-[15px] font-semibold", effective === key ? "text-ink" : "text-ink-muted")}
    >
      <span className={cn("border-b-2 pb-[5px]", effective === key ? "border-holo-cyan" : "border-transparent")}>{label}</span>
    </button>
  );
  return (
    <div className="flex flex-col">
      <Pile
        images={preview.images}
        big={out ? t("v2QuotaAll", { limit: preview.limit }) : t("v2QuotaLeft", { count: preview.remaining })}
        small={out ? t("v2QuotaAllSub") : t("v2QuotaLeftSub", { limit: preview.limit })}
      />
      <div className="text-[13px] text-ink-muted">
        {preview.context === "bulk" ? t("v2KickerBulk") : out ? t("v2KickerOut") : t("v2KickerLeft")}
      </div>
      <div className="mt-[3px] text-[26px] font-bold leading-[1.15] tracking-tight">
        {preview.context === "bulk" ? t("v2TitleBulk") : out ? t("v2TitleOut") : t("v2TitleLeft")}
      </div>
      <p className="mt-2.5 text-sm leading-[1.5] text-[#d4d4d8]">{restockAlertsPausedClient() ? t("v2Included") : t("v2IncludedRestock")}</p>

      {(priceBig || (plans.year && plans.month)) && (
        <div className="mt-3 flex items-end justify-between gap-3">
          {plans.year && plans.month ? (
            <div role="radiogroup" aria-label={t("planGroup")} className="flex gap-[18px]">
              {word("year", t("planYear"))}
              {word("month", t("planMonth"))}
            </div>
          ) : (
            <span />
          )}
          {priceBig && (
            <div className="flex flex-col items-end gap-px pb-1">
              <span className="text-[22px] font-bold tracking-tight tabular-nums">{priceBig}</span>
              {priceSub && <span className="text-[13px] text-ink-muted">{priceSub}</span>}
            </div>
          )}
        </div>
      )}

      {/* Samma köpknapp som överallt — här i nya skannerns form (vit pill). */}
      <div className="mt-4 [&_a]:!h-[54px] [&_a]:!rounded-full [&_button]:!rounded-full">
        <UpgradeButton webCheckout={webCheckout} compact plan={effective} label={cta} tone="light" />
      </div>
      {!plans.pro && <p className="mt-2.5 text-center text-xs leading-[1.45] text-ink-muted">{note ?? tp("subRenewNote")}</p>}
      <p className="mt-2 flex flex-wrap items-center justify-center gap-x-3.5 text-xs text-[#d4d4d8]">
        <Link href="/priser#jamfor" onClick={onClose} className="underline underline-offset-2">
          {t("compareAll")}
        </Link>
        <Link href="/villkor" onClick={onClose} className="underline underline-offset-2">
          {tp("legalTerms")}
        </Link>
        <Link href="/integritetspolicy" onClick={onClose} className="underline underline-offset-2">
          {tp("legalPrivacy")}
        </Link>
      </p>
      <button type="button" onClick={onClose} className="mt-1 h-11 w-full text-[15px] font-medium text-[#d4d4d8]">
        {t("notNow")}
      </button>
    </div>
  );
}

function SignupBody({ preview, onClose }: Parameters<typeof ScannerProSheet>[0]) {
  const t = useTranslations("Paywall");
  const router = useRouter();
  const go = (href: string) => {
    // Brickan parkeras så korten finns kvar när skannern öppnas igen efter kontot.
    preview.onLeave?.();
    onClose();
    router.push(href);
  };
  const saving = preview.context === "save" && preview.waiting > 0;
  return (
    <div className="flex flex-col">
      <Pile
        images={preview.images}
        big={saving ? t("v2WaitingCards", { count: preview.waiting }) : preview.remaining > 0 ? t("v2QuotaLeft", { count: preview.remaining }) : t("v2GuestOut")}
        small={saving ? t("v2WaitingSub") : t("v2GuestSub")}
      />
      <div className="text-[13px] text-ink-muted">{saving ? t("v2KickerSave") : t("v2KickerAccount")}</div>
      <div className="mt-[3px] text-[26px] font-bold leading-[1.15] tracking-tight">{t("v2TitleAccount")}</div>
      <p className="mt-2 text-[15px] leading-[1.45] text-[#d4d4d8]">{t("v2AccountLead")}</p>
      <button type="button" onClick={() => go("/registrera?callbackUrl=/skanna")} className="mt-4 h-[54px] w-full rounded-full bg-ink text-base font-semibold text-[#0a0a0b]">
        {t("signupCreate")}
      </button>
      <button
        type="button"
        onClick={() => go("/logga-in?callbackUrl=/skanna")}
        className="mt-2.5 h-[52px] w-full rounded-full border border-white/10 bg-white/[0.08] text-[15px] font-semibold"
      >
        {t("signupLogin")}
      </button>
      <button type="button" onClick={onClose} className="mt-1 h-11 w-full text-[15px] font-medium text-[#d4d4d8]">
        {t("notNow")}
      </button>
    </div>
  );
}
