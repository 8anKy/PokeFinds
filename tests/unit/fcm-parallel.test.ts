/** Android-push: ett anrop per telefon, men högst 20 samtidigt — och döda tokens rapporteras som förut. */
import { generateKeyPairSync } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { sendFcm } from "@/lib/fcm";

afterEach(() => vi.unstubAllGlobals());

it("skickar till alla men öppnar aldrig fler än 20 anslutningar", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.FCM_SERVICE_ACCOUNT = JSON.stringify({
    project_id: "p",
    client_email: "test@example.test",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
  let open = 0;
  let peak = 0;
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "t", expires_in: 3600 });
    peak = Math.max(peak, ++open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    const { token } = JSON.parse(init.body).message;
    sent.push(token);
    return token === "tok-7" ? new Response("UNREGISTERED", { status: 404 }) : Response.json({});
  });
  const tokens = Array.from({ length: 95 }, (_, i) => `tok-${i}`);
  const { invalidTokens } = await sendFcm(tokens, { title: "T", body: "B" });
  expect(peak).toBe(20);
  expect([...sent].sort()).toEqual([...tokens].sort());
  expect(invalidTokens).toEqual(["tok-7"]);
});
