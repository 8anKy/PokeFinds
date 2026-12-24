import type Stripe from "stripe";

/**
 * Har mejladressen redan haft en provperiod hos oss i Stripe?
 *
 * Raderas kontot försvinner `proSince`/`trialEndsAt` med raden, och samma person kunde
 * registrera sig igen och få 14 nya gratisdagar. Stripes kund och avslutade prenumeration
 * finns kvar, så frågan går att ställa utan att vi sparar något om raderade konton.
 *
 * ⛔ Kastar aldrig: kan Stripe inte svara får kunden sin provperiod. Hellre en gratis för
 * mycket än en köpknapp som dör.
 */
export async function hadStripeTrial(
  stripe: Pick<Stripe, "customers" | "subscriptions">,
  email: string
): Promise<boolean> {
  try {
    const customers = await stripe.customers.list({ email, limit: 10 });
    const pages = await Promise.all(
      customers.data.map((c) => stripe.subscriptions.list({ customer: c.id, status: "all", limit: 10 }))
    );
    return pages.some((page) => page.data.some((sub) => sub.trial_end != null));
  } catch (err) {
    console.error("[billing] Kunde inte slå upp tidigare provperiod i Stripe:", err);
    return false;
  }
}
