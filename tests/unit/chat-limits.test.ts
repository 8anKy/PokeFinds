/**
 * Tak i chatten: ett konto kan inte fylla modereringslistan med anmälningar eller hålla
 * obegränsat många strömmar öppna i den enda webbprocessen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ userId: "u1", findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), valid: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    conversation: {
      findFirst: async () => ({
        id: "c1",
        post: null,
        participants: [{ userId: "u1", lastReadAt: null, user: { id: "u1", name: "Ada", avatarUrl: null } }],
      }),
    },
    chatReport: { findFirst: m.findFirst, create: m.create, update: m.update },
  },
}));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: m.userId, role: "USER" }),
  loginIsValid: m.valid,
  AuthError: class extends Error {},
}));
vi.mock("@/lib/community-v2-server", () => ({ assertCommunityV2: async () => {}, communityV2Request: async () => true }));
vi.mock("@/lib/push-to-user", () => ({ pushToUser: vi.fn() }));

import { POST as report } from "@/app/api/chat/conversations/[id]/report/route";
import { GET as stream } from "@/app/api/chat/stream/route";
import {
  MAX_STREAMS_PER_USER,
  MAX_STREAMS_TOTAL,
  _resetHub,
  connectionCountFor,
  publish,
  subscribe,
  type ChatEvent,
} from "@/lib/chat-hub";
import { clearRateLimit } from "@/lib/rate-limit";

beforeEach(async () => {
  m.userId = "u1";
  m.findFirst.mockReset().mockResolvedValue(null);
  m.create.mockReset().mockResolvedValue({ id: "r1" });
  m.update.mockReset().mockResolvedValue({ id: "r1" });
  m.valid.mockReset().mockResolvedValue(true);
  _resetHub();
  await clearRateLimit("chat-report:u1");
});

describe("anmälan av ett samtal", () => {
  const send = (reason: string) =>
    report(new Request("http://test.local/api", { method: "POST", body: JSON.stringify({ reason }) }), {
      params: Promise.resolve({ id: "c1" }),
    });

  it("en öppen anmälan skrivs om i stället för att bli en till", async () => {
    expect((await send("Skriver hotfulla saker")).status).toBe(201);
    expect(m.create).toHaveBeenCalledTimes(1);

    m.findFirst.mockResolvedValue({ id: "r1" });
    const again = await send("Nu även bilder");
    expect(await again.json()).toEqual({ id: "r1" });
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { reason: "Nu även bilder" } });
    expect(m.findFirst.mock.calls[0][0].where).toEqual({ conversationId: "c1", reporterId: "u1", status: "OPEN" });
  });

  it("den elfte anmälan inom en timme nekas", async () => {
    for (let i = 0; i < 10; i++) expect((await send("Skräppost i chatten")).status).toBe(201);
    expect((await send("Skräppost i chatten")).status).toBe(429);
    expect(m.create).toHaveBeenCalledTimes(10);
  });
});

describe("öppna strömmar", () => {
  const open = (signal?: AbortSignal) => stream(new Request("http://test.local/api/chat/stream", { signal }));

  it("den nya nekas vid taket, de gamla lämnas öppna — annars slår flikarna ut varandra", async () => {
    const opened = await Promise.all(Array.from({ length: MAX_STREAMS_PER_USER }, () => open()));
    expect(opened.every((r) => r.status === 200)).toBe(true);
    expect((await open()).status).toBe(429);
    expect(connectionCountFor("u1")).toBe(MAX_STREAMS_PER_USER);

    // Någon annan påverkas inte, och en stängd ström lämnar plats.
    m.userId = "u2";
    const other = await open();
    expect(other.status).toBe(200);
    m.userId = "u1";
    await opened[0].body!.cancel();
    const next = await open();
    expect(next.status).toBe(200);
    for (const r of [...opened.slice(1), other, next]) await r.body!.cancel();
    expect(connectionCountFor("u1")).toBe(0);
  });

  it("parallella anrop kan inte passera taket tillsammans", async () => {
    const all = await Promise.all(Array.from({ length: MAX_STREAMS_PER_USER + 15 }, () => open()));
    expect(all.filter((r) => r.status === 200)).toHaveLength(MAX_STREAMS_PER_USER);
    for (const r of all) if (r.status === 200) await r.body!.cancel();
  });

  it("503 när hela processen är full", async () => {
    for (let i = 0; i < MAX_STREAMS_TOTAL; i++) subscribe(`annan-${i}`, () => undefined);
    expect((await open()).status).toBe(503);
  });

  describe("en gammal ström", () => {
    const message: ChatEvent = {
      type: "message",
      conversationId: "c1",
      message: { id: "m1", senderId: "u2", body: "hemlig text", createdAt: new Date(0).toISOString() },
    };
    const read: ChatEvent = { type: "read", conversationId: "c1", userId: "u2", readAt: new Date(0).toISOString() };
    const MIN = 60_000;
    afterEach(() => vi.useRealTimers());

    it("återställt lösenord: strömmen stängs utan att få meddelandet", async () => {
      vi.useFakeTimers({ now: 0, toFake: ["Date"] });
      m.valid.mockResolvedValue(false);
      const res = await open();
      vi.setSystemTime(31 * MIN);
      publish("u1", message);
      const text = await res.text(); // tar slut bara om strömmen stängts
      expect(text).toContain(": connected");
      expect(text).not.toContain("hemlig text");
      expect(connectionCountFor("u1")).toBe(0);
    });

    it("giltig inloggning: inget meddelande tappas, och databasen frågas högst en gång per halvtimme", async () => {
      vi.useFakeTimers({ now: 0, toFake: ["Date"] });
      const res = await open();
      const reader = res.body!.getReader();
      const next = async () => new TextDecoder().decode((await reader.read()).value);
      expect(await next()).toContain(": connected");
      publish("u1", message);
      expect(await next()).toContain("hemlig text");
      expect(m.valid).not.toHaveBeenCalled(); // ung ström

      vi.setSystemTime(10 * 60 * MIN);
      publish("u1", read);
      expect(await next()).toContain("event: read");
      expect(m.valid).not.toHaveBeenCalled(); // "Läst" bär inget innehåll
      publish("u1", message);
      expect(await next()).toContain("hemlig text");
      publish("u1", message);
      expect(await next()).toContain("hemlig text");
      expect(m.valid).toHaveBeenCalledTimes(1);
      expect(connectionCountFor("u1")).toBe(1);
      await reader.cancel();
    });

    it("ett databasfel stänger inte strömmen", async () => {
      vi.useFakeTimers({ now: 0, toFake: ["Date"] });
      m.valid.mockRejectedValue(new Error("nere"));
      const res = await open();
      const reader = res.body!.getReader();
      await reader.read();
      vi.setSystemTime(31 * MIN);
      publish("u1", message);
      expect(new TextDecoder().decode((await reader.read()).value)).toContain("hemlig text");
      await reader.cancel();
    });
  });

  it("en redan avbruten förfrågan lämnar ingen ström kvar", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await open(ctrl.signal);
    expect(connectionCountFor("u1")).toBe(0);
  });
});
