/**
 * IP-taket på de publika läsvägarna (lib/public-limit.ts) och skannerns gästtak som bygger på det.
 * Räknarna ligger i minnet och delas av hela filen ⇒ varje test har en egen adress.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/queue", () => ({ getRedis: () => null }));
vi.mock("@/lib/auth", () => ({
  auth: async () => null,
  requireEntitledUser: vi.fn(),
  AuthError: class AuthError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
}));

import { clientIp } from "@/lib/client-ip";
import { limitableIp, overIpLimit, publicLimit } from "@/lib/public-limit";
import { guestIpLimit, resolveScanActorKey } from "@/lib/scan-actor";

const from = (ip: string | null, headers: Record<string, string> = {}) =>
  new Request("https://scoutr.se/api/x", { headers: { ...(ip ? { "x-forwarded-for": ip } : {}), ...headers } });

const device = () => crypto.randomUUID();

describe("limitableIp", () => {
  it("en vanlig besökaradress räknas", () => {
    expect(limitableIp(from("81.230.10.1"))).toBe("81.230.10.1");
    expect(limitableIp(from("100.128.0.1"))).toBe("100.128.0.1"); // strax utanför 100.64.0.0/10
    expect(limitableIp(from("2a00:801:1:2::3"))).not.toBeNull();
  });

  it("⛔ okänd adress och proxyns egen adress räknas ALDRIG — alla hade delat samma tak", () => {
    expect(clientIp(from(null))).toBe("anon"); // reservvärdet limitableIp jämför med
    expect(limitableIp(from(null))).toBeNull();
    for (const ip of ["100.64.0.7", "10.1.2.3", "192.168.0.1", "172.20.0.1", "127.0.0.1", "::1", "::ffff:10.0.0.1", "fd12:3456::1"]) {
      expect(limitableIp(from(ip)), ip).toBeNull();
    }
  });
});

describe("overIpLimit", () => {
  it("släpper igenom exakt taket och stoppar sedan", async () => {
    const req = from("81.230.10.2");
    for (let i = 0; i < 5; i++) expect(await overIpLimit(req, "test", 5)).toBe(false);
    expect(await overIpLimit(req, "test", 5)).toBe(true);
  });

  it("varje hink och varje adress har sin egen räknare", async () => {
    const req = from("81.230.10.3");
    await overIpLimit(req, "a", 1);
    expect(await overIpLimit(req, "a", 1)).toBe(true);
    expect(await overIpLimit(req, "b", 1)).toBe(false);
    expect(await overIpLimit(from("81.230.10.4"), "a", 1)).toBe(false);
  });

  it("utan adress stoppas ingen, hur många anrop det än är", async () => {
    for (let i = 0; i < 20; i++) expect(await overIpLimit(from(null), "test", 1)).toBe(false);
  });
});

describe("publicLimit", () => {
  it("under taket: inget svar. Över: 429 som ALDRIG får cachas", async () => {
    const req = from("81.230.10.5");
    expect(await publicLimit(req, "feed", 1)).toBeNull();
    const res = await publicLimit(req, "feed", 1);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("cache-control")).toBe("no-store");
    expect((await res!.json()).code).toBe("rateLimit"); // översätts på /en/
  });
});

describe("guestIpLimit (skannern)", () => {
  it("ett nytt påhittat enhets-id per anrop går inte längre förbi taket", async () => {
    const call = async () => {
      const req = from("81.230.10.6", { "x-foilio-device": device() });
      await guestIpLimit(req, await resolveScanActorKey(req), "scan", 3);
    };
    for (let i = 0; i < 3; i++) await call();
    await expect(call()).rejects.toMatchObject({ status: 429 });
  });

  it("inloggade berörs aldrig", async () => {
    for (let i = 0; i < 10; i++) await guestIpLimit(from("81.230.10.7"), "u:abc", "scan", 1);
  });

  it("gäster på olika adresser delar inte tak", async () => {
    await guestIpLimit(from("81.230.10.8"), "d:x", "scan", 1);
    await expect(guestIpLimit(from("81.230.10.9"), "d:x", "scan", 1)).resolves.toBeUndefined();
  });
});
