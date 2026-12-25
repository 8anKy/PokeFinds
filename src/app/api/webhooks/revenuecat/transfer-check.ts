/**
 * ÄR DEN FLYTTADE PRENUMERATIONEN AKTIV? (2026-12-25)
 *
 * "Återställ köp" på ett nytt konto flyttar det gamla köpet dit, och RevenueCat skickar TRANSFER — ett event
 * som varken bär utgångsdatum eller säger om köpet fortfarande gäller. Mottagaren fick PREMIUM ändå, och
 * inget event tar bort det: EXPIRATION har redan fyrat, på det gamla kontot. Ett betalt månadsköp kunde
 * alltså ge Pro för alltid. RevenueCat rekommenderar själva att man frågar GET /subscribers efter en webhook.
 *
 * ⛔ NEKA BARA MED BEVIS: rättigheten finns hos kunden och dess slutdatum har passerat. Allt annat — inget
 *    svar, ingen rättighet i svaret, oläsbart datum — är "unknown" och ger Pro som förut. Apples granskare
 *    köper med ett sandbox-konto och får just en TRANSFER; ett nekat köp där stoppar en hel lansering.
 * ⛔ Döm inte på avsändarens plan i vår databas: köper man om en utgången prenumeration på ett nytt konto
 *    står avsändaren redan på FREE, och köparen har betalat.
 */
/** Samma rättighet som appen frågar efter (`ENTITLEMENT` i lib/purchases.ts). */
const ENTITLEMENT = "premium";
const TIMEOUT_MS = 8_000;

export interface TransferCheck {
  verdict: "active" | "expired" | "unknown";
  /** När rättigheten tar slut. null = okänt, eller ett köp utan slutdatum. */
  expiresAt: Date | null;
}

const UNKNOWN: TransferCheck = { verdict: "unknown", expiresAt: null };

const toDate = (value: unknown): Date | null => {
  if (typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Tolkar svaret från GET /v1/subscribers. Listan bär även utgångna rättigheter — datumet avgör. */
export function judgeSubscriber(body: unknown, now: Date = new Date()): TransferCheck {
  const entitlements = (body as { subscriber?: { entitlements?: Record<string, unknown> } } | null)?.subscriber?.entitlements;
  const ent = entitlements?.[ENTITLEMENT] as { expires_date?: unknown; grace_period_expires_date?: unknown } | undefined;
  if (!ent) return UNKNOWN;
  if (ent.expires_date === null) return { verdict: "active", expiresAt: null };
  const expires = toDate(ent.expires_date);
  if (!expires) return UNKNOWN;
  // Betalningsproblem: Apple/Google låter prenumerationen löpa vidare en tid efter slutdatumet.
  const grace = toDate(ent.grace_period_expires_date);
  const ends = grace && grace > expires ? grace : expires;
  return { verdict: ends > now ? "active" : "expired", expiresAt: ends };
}

export async function checkTransferredSubscription(userId: string): Promise<TransferCheck> {
  // Appens publika SDK-nyckel används när ingen hemlig nyckel är satt. Dokumentationen säger inte
  // uttryckligen att den räcker här: nekas den blir varje svar "unknown" (HTTP 401/403 i loggen), och då
  // behövs REVENUECAT_SECRET_KEY i Railway. Rättigheterna är gemensamma för alla plattformar.
  const key =
    process.env.REVENUECAT_SECRET_KEY || process.env.NEXT_PUBLIC_RC_IOS_KEY || process.env.NEXT_PUBLIC_RC_ANDROID_KEY;
  if (!key) return UNKNOWN;
  try {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[revenuecat] kunde inte kontrollera en flyttad prenumeration: HTTP ${res.status}`);
      return UNKNOWN;
    }
    return judgeSubscriber(await res.json());
  } catch (err) {
    console.error("[revenuecat] kunde inte kontrollera en flyttad prenumeration:", err instanceof Error ? err.message : err);
    return UNKNOWN;
  }
}
