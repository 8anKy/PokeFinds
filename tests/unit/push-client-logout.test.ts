/**
 * Utloggningen tar bort telefonen från kontot, inloggningen registrerar den igen — utan omstart av appen.
 * Fallerar det andra ledet står betalande användare utan larm till nästa kallstart.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => ({
  listeners: {} as Record<string, (e: unknown) => void>,
  permission: "granted",
  registered: 0,
}));
// Som telefonen: varje register() ger ett nytt "registration" med samma token.
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    addListener: async (name: string, fn: (e: unknown) => void) => void (push.listeners[name] = fn),
    checkPermissions: async () => ({ receive: push.permission }),
    requestPermissions: async () => ({ receive: push.permission }),
    register: async () => {
      push.registered++;
      push.listeners.registration?.({ value: "T".repeat(64) });
    },
  },
}));

import { refreshPush, unregisterPush } from "@/lib/push-client";

const fetchMock = vi.fn();
let store: Record<string, string>;
beforeEach(() => {
  store = {};
  push.permission = "granted";
  push.registered = 0;
  fetchMock.mockReset().mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { cookie: "fo_auth=1" });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => void (store[k] = v),
    removeItem: (k: string) => void delete store[k],
  });
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, getPlatform: () => "ios" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const calls = () => fetchMock.mock.calls.map(([url, init]) => [init.method, url, JSON.parse(init.body).token]);

describe("push vid ut- och inloggning", () => {
  it("logga ut ⇒ DELETE med telefonens token, logga in ⇒ samma telefon registreras igen", async () => {
    await refreshPush(); // appstart
    await unregisterPush();
    expect(store).toEqual({});
    await refreshPush(); // inloggning utan omstart
    const t = "T".repeat(64);
    expect(calls()).toEqual([
      ["POST", "/api/push/subscribe", t],
      ["DELETE", "/api/push/subscribe", t],
      ["POST", "/api/push/subscribe", t],
    ]);
    expect(Object.values(store)).toEqual([t]);
  });

  it("utan sparad token (webben) skickas inget", async () => {
    await unregisterPush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("utan nät går utloggningen igenom, och token ligger kvar till nästa försök", async () => {
    await refreshPush();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(unregisterPush()).resolves.toBeUndefined();
    expect(Object.values(store)).toHaveLength(1);
  });

  it("ett anrop som hänger släpps efter 1,5 s", async () => {
    await refreshPush();
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))))
    );
    let done = false;
    const p = unregisterPush().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1400);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(done).toBe(true);
  });

  it("avstängd lagring kastar inte", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
    });
    await expect(unregisterPush()).resolves.toBeUndefined();
  });

  it("utloggad eller utan tillstånd: ingen registrering", async () => {
    push.permission = "denied";
    await refreshPush();
    push.permission = "granted";
    vi.stubGlobal("document", { cookie: "" });
    await refreshPush();
    expect(push.registered).toBe(0);
  });
});
