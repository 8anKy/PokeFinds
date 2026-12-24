/**
 * dispatchPendingAlerts körs inne i scrape-all, cardmarket-refresh och hot-card-refresh, och de
 * loggarna är publika. I SES sandlåda citerar Amazon varje avvisad mottagare i svaret.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { alert: db } }));

const ALERT = {
  id: "alert_1",
  type: "PRICE_DROP",
  message: "Priset har sjunkit",
  retryCount: 0,
  productId: null,
  storeListingId: null,
  retailerId: null,
  notBefore: null,
  priceOre: null,
  product: null,
  storeListing: null,
  user: { id: "user_1", name: "Anna", email: "anna@example.com", notificationSettings: { email: true } },
};

describe("dispatchPendingAlerts när mejlet avvisas", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("EMAIL_MODE", "");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("SES_ACCESS_KEY_ID", "AKIDEXAMPLE");
    vi.stubEnv("SES_SECRET_ACCESS_KEY", "hemlig");
    vi.stubEnv("SES_SHARE", "100");
    db.findMany.mockResolvedValue([ALERT]);
    db.update.mockResolvedValue({});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loggen bär larmets id och Amazons svar men inte adressen, och larmet försöks om", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              message:
                "Email address is not verified. The following identities failed the check in region EU-NORTH-1: anna@example.com",
            }),
            { status: 400, headers: { "x-amzn-errortype": "MessageRejected" } }
          )
      )
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { dispatchPendingAlerts } = await import("@/services/notifications");

    expect(await dispatchPendingAlerts()).toEqual({ sent: 0, failed: 1 });

    const logged = error.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("alert_1");
    expect(logged).toContain("SES 400 MessageRejected");
    expect(logged).toContain("a***@e***.com");
    expect(logged).not.toContain("anna@example.com");
    expect(db.update).toHaveBeenCalledWith({
      where: { id: "alert_1" },
      data: { retryCount: 1, status: "PENDING" },
    });
  });
});
