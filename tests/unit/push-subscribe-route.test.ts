/**
 * /api/push/subscribe: registrering med tak och formkontroll, och DELETE vid utloggning. En riktig token som
 * avvisas = uteblivna larm utan att någon märker det, så formen prövas mot båda leverantörernas tokens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { update: vi.fn() },
  pushToken: { upsert: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
}));
const requireUser = vi.hoisted(() => vi.fn());
const loginIsValid = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/queue", () => ({ getRedis: () => null }));
vi.mock("@/lib/auth", () => ({
  requireUser,
  loginIsValid,
  AuthError: class extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
}));

import { DELETE, POST } from "@/app/api/push/subscribe/route";

const call = (fn: typeof POST, method: string, body: unknown) =>
  fn(new Request("https://scoutr.se/api/push/subscribe", { method, body: JSON.stringify(body) }));
const post = (body: unknown) => call(POST, "POST", body);
const del = (body: unknown) => call(DELETE, "DELETE", body);

const APNS = "0123456789ABCDEF".repeat(4);
const FCM = `dGVzdA_x-1:APA91b${"Hq-_9".repeat(26)}`;

let n = 0;
beforeEach(() => {
  for (const f of [db.user.update, db.pushToken.upsert, db.pushToken.deleteMany]) f.mockReset().mockResolvedValue({});
  db.pushToken.findMany.mockReset().mockResolvedValue([]);
  requireUser.mockReset().mockResolvedValue({ id: `u${++n}` });
  loginIsValid.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.restoreAllMocks());

describe("POST", () => {
  it("tar emot både Apples och Googles tokens, oavsett vad platform säger", async () => {
    for (const token of [APNS, APNS.toLowerCase(), FCM]) {
      for (const platform of ["ios", "android"]) expect((await post({ token, platform })).status).toBe(200);
    }
    expect(db.pushToken.upsert).toHaveBeenCalledTimes(6);
  });

  it("efter ett återställt lösenord kan telefonen inte lägga tillbaka sig själv", async () => {
    loginIsValid.mockResolvedValue(false);
    expect((await post({ token: FCM })).status).toBe(401);
    expect(db.pushToken.upsert).not.toHaveBeenCalled();
  });

  it("avvisar det som omöjligt är en token", async () => {
    for (const token of ["kort", "a b".repeat(20), "x".repeat(401), `${APNS}\n`]) {
      expect((await post({ token })).status, JSON.stringify(token)).toBe(400);
    }
    expect(db.pushToken.upsert).not.toHaveBeenCalled();
  });

  it("behåller tio telefoner per konto, och aldrig utan den som just registrerades", async () => {
    db.pushToken.findMany.mockResolvedValue([{ id: "gammal-1" }, { id: "gammal-2" }]);
    await post({ token: FCM, platform: "android" });
    const q = db.pushToken.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ userId: `u${n}`, token: { not: FCM } });
    expect(q.orderBy).toEqual({ createdAt: "desc" });
    expect(q.skip).toBe(9);
    expect(db.pushToken.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["gammal-1", "gammal-2"] } } });
  });

  it("en vanlig användare (få telefoner) får inget raderat", async () => {
    await post({ token: FCM });
    expect(db.pushToken.deleteMany).not.toHaveBeenCalled();
  });

  it("felrapporten kan inte skriva egna rader i serverloggen", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await post({ error: `registrationError: x\r\n[billing] påhittad rad\t${"y".repeat(900)}` });
    const line = String(log.mock.calls[0][0]);
    expect(line).not.toMatch(/\p{Cc}/u);
    expect(line).toContain("registrationError: x [billing]");
    expect(line.length).toBeLessThan(560);
    expect(db.user.update.mock.calls[0][0].data.lastPushError).not.toMatch(/\p{Cc}/u);
  });

  it("61:a registreringen på en timme stoppas", async () => {
    for (let i = 0; i < 60; i++) expect((await post({ token: APNS })).status).toBe(200);
    expect((await post({ token: APNS })).status).toBe(429);
  });
});

describe("DELETE (utloggning)", () => {
  it("tar bort telefonen från det EGNA kontot, aldrig någon annans rad", async () => {
    expect((await del({ token: APNS })).status).toBe(200);
    expect(db.pushToken.deleteMany).toHaveBeenCalledWith({ where: { token: APNS, userId: `u${n}` } });
  });

  it("kräver en token — ett tomt anrop raderar inte alla telefoner", async () => {
    expect((await del({})).status).toBe(400);
    expect(db.pushToken.deleteMany).not.toHaveBeenCalled();
  });
});
