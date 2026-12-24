/**
 * En provperiod per person: ett raderat och nyregistrerat konto ska inte få 14 nya
 * gratisdagar. Stripes egna poster är det enda som finns kvar att fråga.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  customersList: vi.fn(),
  subscriptionsList: vi.fn(),
  createSession: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1" }), AuthError: class extends Error {} }));
vi.mock("@/lib/db", () => ({
  prisma: { user: { findUnique: m.findUnique } },
  withDbRetry: (fn: () => unknown) => fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true }) }));
vi.mock("@/lib/legal-entity", () => ({ legalEntity: () => ({ name: "Test" }) }));
vi.mock("@/services/creator-codes", () => ({ checkoutPromotionCodeFor: async () => null }));
vi.mock("@/lib/stripe", () => ({
  automaticTaxEnabled: () => false,
  getStripe: () => ({
    customers: { list: m.customersList },
    subscriptions: { list: m.subscriptionsList },
    checkout: { sessions: { create: m.createSession } },
  }),
}));

import { POST } from "@/app/api/billing/checkout/route";
import { hadStripeTrial } from "@/lib/stripe-trial";

const USER = {
  id: "u1",
  email: "ash@example.se",
  name: "Ash",
  planTier: "FREE",
  stripeCustomerId: "cus_ny",
  stripeProUntil: null,
  stripeSubscriptionId: null,
  proSince: null,
  trialEndsAt: null,
};

const checkout = (plan: string) =>
  POST(new Request("https://scoutr.se/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan }) }));
const session = () => m.createSession.mock.calls[0][0];

beforeEach(() => {
  vi.stubEnv("STRIPE_PRICE_ID_PRO_COMMIT", "price_year");
  vi.stubEnv("STRIPE_PRICE_ID_PRO_MONTHLY", "price_month");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://scoutr.se");
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.findUnique.mockReset().mockResolvedValue(USER);
  m.customersList.mockReset().mockResolvedValue({ data: [{ id: "cus_ny" }] });
  m.subscriptionsList.mockReset().mockResolvedValue({ data: [] });
  m.createSession.mockReset().mockResolvedValue({ url: "https://checkout.stripe.com/x" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("hadStripeTrial", () => {
  const stripe = { customers: { list: m.customersList }, subscriptions: { list: m.subscriptionsList } } as unknown as Parameters<
    typeof hadStripeTrial
  >[0];

  it("hittar en avslutad provperiod på en äldre kund med samma adress", async () => {
    m.customersList.mockResolvedValue({ data: [{ id: "cus_ny" }, { id: "cus_gammal" }] });
    m.subscriptionsList.mockImplementation(async ({ customer }: { customer: string }) => ({
      data: customer === "cus_gammal" ? [{ status: "canceled", trial_end: 1_790_000_000 }] : [],
    }));
    expect(await hadStripeTrial(stripe, USER.email)).toBe(true);
    expect(m.customersList).toHaveBeenCalledWith({ email: USER.email, limit: 10 });
    // Utan "all" döljer Stripe de avslutade — alltså precis dem vi letar efter.
    expect(m.subscriptionsList).toHaveBeenCalledWith({ customer: "cus_gammal", status: "all", limit: 10 });
  });

  it("en prenumeration utan provperiod räknas inte", async () => {
    m.subscriptionsList.mockResolvedValue({ data: [{ status: "canceled", trial_end: null }] });
    expect(await hadStripeTrial(stripe, USER.email)).toBe(false);
  });

  it("kastar aldrig när Stripe inte svarar", async () => {
    m.customersList.mockRejectedValue(new Error("nere"));
    expect(await hadStripeTrial(stripe, USER.email)).toBe(false);
  });
});

describe("kassan", () => {
  it("ny kund får provperioden", async () => {
    expect((await checkout("year")).status).toBe(200);
    expect(session().subscription_data.trial_period_days).toBe(14);
    expect(session().custom_text.terms_of_service_acceptance.message).toContain("14 dagarna är gratis");
  });

  it("den som redan provat betalar direkt, och texten lovar inget annat", async () => {
    m.subscriptionsList.mockResolvedValue({ data: [{ status: "canceled", trial_end: 1_790_000_000 }] });
    expect((await checkout("year")).status).toBe(200);
    expect(session().subscription_data).not.toHaveProperty("trial_period_days");
    expect(session().custom_text.terms_of_service_acceptance.message).not.toContain("gratis");
  });

  it("månadsplanen frågar inte Stripe i onödan", async () => {
    expect((await checkout("month")).status).toBe(200);
    expect(m.customersList).not.toHaveBeenCalled();
    expect(session().subscription_data).not.toHaveProperty("trial_period_days");
  });
});
