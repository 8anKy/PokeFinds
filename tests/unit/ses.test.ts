/**
 * Amazon SES: signaturen mot facit, vägvalet per lane/andel, och spärrlistans dom.
 * Facit är uträknat med AWS egen signerare (@smithy/signature-v4) med samma indata.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inSesShare, planSuppressionSync, signSesRequest, type SesRequest } from "@/lib/ses";

const cfg = {
  region: "eu-north-1",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};
const NOW = new Date("2026-12-23T12:34:56.789Z");
const signature = (req: SesRequest) => signSesRequest(req, cfg, NOW).headers.Authorization.split("Signature=")[1];

describe("signSesRequest mot AWS egen signerare", () => {
  it("POST med å/ä/ö i kroppen", () => {
    expect(
      signature({ method: "POST", segments: ["v2", "email", "outbound-emails"], body: JSON.stringify({ hej: "åäö" }) })
    ).toBe("81ccb3870bd9e5dfcfc676307f5abf629451be0d8540decf224e52a90fa4f6f3");
  });
  it("GET med specialtecken i sidtoken", () => {
    const req: SesRequest = {
      method: "GET",
      segments: ["v2", "email", "suppression", "addresses"],
      query: { PageSize: "1000", NextToken: "a+b/c==" },
    };
    expect(signature(req)).toBe("1a5eafe45f63c9fc324b976198772c874faf67c68b243aad3ba0685bf8a56d99");
    expect(signSesRequest(req, cfg, NOW).url).toBe(
      "https://email.eu-north-1.amazonaws.com/v2/email/suppression/addresses?NextToken=a%2Bb%2Fc%3D%3D&PageSize=1000"
    );
  });
  it("DELETE med plus och snabel-a i vägen (dubbelkodad i signaturen)", () => {
    expect(
      signature({ method: "DELETE", segments: ["v2", "email", "suppression", "addresses", "anna.o+tcg@example.com"] })
    ).toBe("c7741b92efeb0d9a1356995c4f9f984633581f6f21b0e1fcf9faa5b7a7f61a7e");
  });
});

describe("SES_SHARE", () => {
  const adresser = Array.from({ length: 2000 }, (_, i) => `user${i}@example.com`);
  it("0 = ingen, 100 = alla, och andelen stämmer ungefär", () => {
    expect(adresser.some((a) => inSesShare(a, 0))).toBe(false);
    expect(adresser.every((a) => inSesShare(a, 100))).toBe(true);
    const n = adresser.filter((a) => inSesShare(a, 20)).length;
    expect(n).toBeGreaterThan(320);
    expect(n).toBeLessThan(480);
  });
  it("en höjning flyttar bara över NYA mottagare", () => {
    expect(adresser.filter((a) => inSesShare(a, 10)).every((a) => inSesShare(a, 30))).toBe(true);
  });
  it("skiftläget i adressen spelar ingen roll", () => {
    expect(adresser.every((a) => inSesShare(a, 50) === inSesShare(a.toUpperCase(), 50))).toBe(true);
  });
});

describe("mailer med SES", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const svar = (status: number, headers: Record<string, string> = {}, body: unknown = { id: "re_1", MessageId: "ses-1" }) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(body), { status, headers });
      })
    );
  const mejl = { to: "a@b.se", subject: "Påfyllt", html: "<p>å</p>", text: "å" };

  beforeEach(() => {
    calls.length = 0;
    vi.resetModules();
    vi.stubEnv("EMAIL_MODE", "");
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("SES_ACCESS_KEY_ID", "AKIDEXAMPLE");
    vi.stubEnv("SES_SECRET_ACCESS_KEY", "hemlig");
    vi.stubEnv("SES_SHARE", "100");
    svar(200);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("larm går via SES, EN begäran, rätt kropp", async () => {
    const { sendMail } = await import("@/lib/mailer");
    const res = await sendMail({ ...mejl, lane: "alert" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://email.eu-north-1.amazonaws.com/v2/email/outbound-emails");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.FromEmailAddress).toMatch(/@scoutr\.se>$/);
    expect(body.Destination.ToAddresses).toEqual(["a@b.se"]);
    expect(body.Content.Simple.Subject.Data).toBe("Påfyllt");
    expect(body.Content.Simple.Headers).toBeUndefined();
    expect(res).toEqual({ id: "ses-1", provider: "ses" });
  });

  it("massutskick bär båda avanmälningsheadrarna", async () => {
    const { sendMail } = await import("@/lib/mailer");
    await sendMail({ ...mejl, lane: "bulk", unsubscribeUrl: "https://scoutr.se/u" });
    expect(JSON.parse(String(calls[0].init.body)).Content.Simple.Headers).toEqual([
      { Name: "List-Unsubscribe", Value: "<https://scoutr.se/u>" },
      { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
    ]);
  });

  it("⛔ kontomejl går ALDRIG via SES, inte ens vid 100 %", async () => {
    const { sendMail } = await import("@/lib/mailer");
    await sendMail(mejl);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
  });

  it.each(["", "0", "nej", "-5"])("SES_SHARE=%j ⇒ avstängt, larm går via Resend", async (share) => {
    vi.stubEnv("SES_SHARE", share);
    const { sendMail } = await import("@/lib/mailer");
    await sendMail({ ...mejl, lane: "alert" });
    expect(calls.map((c) => c.url)).toEqual(["https://api.resend.com/emails"]);
  });

  it("saknade nycklar ⇒ Resend även när andelen är 100", async () => {
    vi.stubEnv("SES_ACCESS_KEY_ID", "");
    const { sendMail } = await import("@/lib/mailer");
    await sendMail({ ...mejl, lane: "alert" });
    expect(calls[0].url).toBe("https://api.resend.com/emails");
  });

  it("⛔ kontofel (sandlåda, pausat, fel nyckel) är aldrig permanenta — och skickas inte om via Resend", async () => {
    const { sendMail, isPermanentMailError } = await import("@/lib/mailer");
    for (const [status, type] of [
      [400, "MessageRejected"],
      [400, "SendingPausedException"],
      [403, "InvalidSignatureException"],
      [429, "TooManyRequestsException"],
      [500, "InternalFailure"],
    ] as const) {
      calls.length = 0;
      svar(status, { "x-amzn-errortype": type }, {});
      await expect(sendMail({ ...mejl, lane: "alert" })).rejects.toSatisfy((e) => !isPermanentMailError(e));
      expect(calls).toHaveLength(1);
    }
    svar(400, { "x-amzn-errortype": "BadRequestException" }, {});
    await expect(sendMail({ ...mejl, lane: "alert" })).rejects.toSatisfy((e) => isPermanentMailError(e));
  });
});

describe("spärrlistan", () => {
  const at = new Date("2026-12-20T10:00:00Z");
  const listad = (email: string, reason: "BOUNCE" | "COMPLAINT" = "BOUNCE") => ({ email, reason, at });

  it("spärrar nya, släpper borttagna, rensar adresser utan konto", () => {
    const plan = planSuppressionSync(
      [listad("Ny@x.se"), listad("redan@x.se"), listad("raderad@x.se", "COMPLAINT")],
      [
        { id: "1", email: "ny@x.se", emailSuppressedAt: null },
        { id: "2", email: "redan@x.se", emailSuppressedAt: at },
        { id: "3", email: "bytt-adress@x.se", emailSuppressedAt: at },
      ]
    );
    expect(plan).toEqual({
      suppress: [{ id: "1", reason: "BOUNCE", at }],
      release: ["3"],
      orphans: ["raderad@x.se"],
    });
  });

  it("⛔ en sida som faller kastar — en halv lista får aldrig häva spärrar", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        n++ === 0
          ? new Response(
              JSON.stringify({
                SuppressedDestinationSummaries: [{ EmailAddress: "a@x.se", Reason: "BOUNCE", LastUpdateTime: 1766224800 }],
                NextToken: "sida2",
              })
            )
          : new Response("", { status: 500 })
      )
    );
    const { listSuppressed } = await import("@/lib/ses");
    await expect(listSuppressed(cfg)).rejects.toThrow(/500/);
    vi.unstubAllGlobals();
  });
});
