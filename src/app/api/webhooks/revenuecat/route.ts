import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { syncDiscordRoles } from "@/services/discord-sync";
import {
  planChangesForEvent,
  subscriptionStatesForEvent,
  trialForEvent,
  type Plan,
  type SubscriptionState,
} from "./mapping";
import { checkTransferredSubscription } from "./transfer-check";

export const dynamic = "force-dynamic";

function msToDate(value: unknown): Date | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value) : null;
}

export async function POST(req: Request) {
  // Verifiering = delad hemlig Authorization-header satt i RevenueCat-dashboarden.
  if (req.headers.get("authorization") !== process.env.REVENUECAT_WEBHOOK_AUTH) {
    return new Response("unauthorized", { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const event = body?.event;
  const eventType = String(event?.type);

  // ⛔ ETT EVENT KAN RÖRA FLERA ANVÄNDARE. TRANSFER bär ingen `app_user_id` alls
  // utan `transferred_to`/`transferred_from` — se mapping.ts. Den gamla koden
  // läste bara `app_user_id` och svarade tyst 200 på varje transfer.
  const changes = planChangesForEvent(event);
  // Förnyelsestatus är en EGEN dom (mapping.ts): CANCELLATION rör inte planen
  // (access kvar till EXPIRATION) men MÅSTE skrivas — annars står en uppsagd
  // kund som prenumerant i adminen tills perioden tar slut.
  const states = subscriptionStatesForEvent(event);
  const trial = trialForEvent(event);
  const periodType = typeof event?.period_type === "string" ? event.period_type : null;

  const perUser = new Map<string, { plan: Plan | null; state: SubscriptionState | null }>();
  for (const c of changes) perUser.set(c.userId, { plan: c.plan, state: null });
  for (const st of states) {
    const cur = perUser.get(st.userId);
    if (cur) cur.state = st;
    else perUser.set(st.userId, { plan: null, state: st });
  }

  for (const [userId, wanted] of perUser) {
    let { plan, state } = wanted;
    // Läs föregående plan FÖRE skrivningen — annars går en nedgradering inte att
    // spåra i efterhand. 2026-07-08 satte en EXPIRATION ägarkontot till FREE utan
    // ett enda spår, och ALLA restock-larm dog tyst i fyra dygn. Nu loggas varje
    // plan-ändring som webhooken gör (även no-op) så det syns i AuditLog.
    const before = await prisma.user.findUnique({
      where: { id: userId },
      select: { planTier: true, proSince: true, trialEndsAt: true },
    });
    if (!before) continue; // raderat konto, eller ett id som inte är vårt

    // En TRANSFER säger inte om prenumerationen fortfarande gäller — se transfer-check.ts.
    // Utgången ⇒ mottagaren rörs inte alls (kan ha Pro av andra skäl), bara loggraden skrivs.
    const check = eventType === "TRANSFER" && plan === "PREMIUM" ? await checkTransferredSubscription(userId) : null;
    if (check?.verdict === "expired") {
      plan = null;
      state = null;
    } else if (check?.expiresAt && state) {
      state = { ...state, expiresAt: check.expiresAt };
    }

    const environment =
      state?.environment ?? (typeof event?.environment === "string" ? event.environment : null);

    const data: Prisma.UserUpdateManyMutationInput = {};
    if (plan) data.planTier = plan;
    // null skriver ALDRIG över ett känt värde: ett BILLING_ISSUE säger inget om
    // förnyelsen och får inte radera att kunden faktiskt förnyas.
    if (state && state.willRenew !== null) data.rcWillRenew = state.willRenew;
    if (state?.expiresAt) data.rcExpiresAt = state.expiresAt;
    if (environment && check?.verdict !== "expired") data.rcEnvironment = environment;
    // "Prenumerant sedan" = första BETALDA aktiveringen. Sätts en gång, skrivs
    // aldrig över, och aldrig av ett SANDBOX-köp (en testare är inte en kund).
    // ⛔ En PROVPERIOD är inte betald (2026-10-19): den ger PREMIUM men inget
    // proSince. Den första förnyelsen efter provperioden är då första betalningen —
    // planTier står redan på PREMIUM då, därav grenen för `trialEndsAt`.
    if (
      plan === "PREMIUM" &&
      periodType !== "TRIAL" &&
      (before.planTier !== "PREMIUM" || before.trialEndsAt != null) &&
      !before.proSince &&
      environment !== "SANDBOX"
    ) {
      data.proSince = msToDate(event?.purchased_at_ms) ?? new Date();
    }
    if (trial && trial.userId === userId) {
      data.trialStartedAt = trial.startedAt;
      data.trialEndsAt = trial.endsAt;
      data.trialSource = trial.source;
      data.trialProductId = trial.productId;
      data.trialValueSentAt = null;
      data.trialReminderSentAt = null;
    }

    // updateMany = ingen krasch om id:t inte finns (race mot kontoradering).
    await prisma.user.updateMany({ where: { id: userId }, data });
    await prisma.auditLog.create({
      data: {
        userId,
        action: "user.plan.revenuecat",
        entityType: "User",
        entityId: userId,
        metadata: {
          event: eventType,
          from: before.planTier,
          to: plan ?? before.planTier,
          willRenew: state?.willRenew ?? null,
          expiresAt: state?.expiresAt?.toISOString() ?? null,
          eventId: typeof event?.id === "string" ? event.id : null,
          // "expired" = Pro nekades, "unknown" = RevenueCat gick inte att fråga och Pro gavs ändå.
          ...(check ? { transferCheck: check.verdict, transferExpiresAt: check.expiresAt?.toISOString() ?? null } : {}),
          // Svarar på "betalade de på riktigt?" ur vår egen data (2026-08-30): tre
          // INITIAL_PURCHASE samma dag som en TestFlight-build gick ut syntes i
          // RevenueCat men aldrig hos Apple — sandbox-köp bär `environment: SANDBOX`
          // och provperioder `period_type: TRIAL/INTRO`, och ingetdera loggades.
          environment,
          periodType,
          store: typeof event?.store === "string" ? event.store : null,
          productId: typeof event?.product_id === "string" ? event.product_id : null,
          price: typeof event?.price === "number" ? event.price : null,
          currency: typeof event?.currency === "string" ? event.currency : null,
        },
      },
    });

    // Discord-rollen följer planen. Särskilt viktigt för EXPIRATION, som sätter
    // FREE ovillkorligt — utan det här hade en utgången app-prenumeration behållit
    // Pro-rollen i servern till nästa nattkörning. Kastar aldrig. Bara vid en
    // PLAN-ändring: en uppsägning ändrar ingen roll förrän den löper ut.
    if (plan) await syncDiscordRoles(userId, `Scoutr: RevenueCat ${eventType}`);
  }

  return new Response("ok", { status: 200 });
}
