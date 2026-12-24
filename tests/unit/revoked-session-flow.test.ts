/**
 * En återkallad inloggning (raderat konto, återställt lösenord) ska bli en REN utloggning
 * (2026-12-24). Cookien låg kvar, middleware såg en inloggad och `fo_auth` stod på 1. Med
 * gästkort sparade på telefonen laddade inloggningssidan då om sig själv utan slut.
 *
 * Testet kör den äkta middleware, den äkta NextAuth-läsningen och den äkta importen mot en
 * liten låtsaswebbläsare (cookieburk, localStorage, `window.location`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { decode, encode, type JWT } from "next-auth/jwt";

const m = vi.hoisted(() => ({ findUnique: vi.fn(), refresh: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique: m.findUnique, update: async () => ({}) } } }));
vi.mock("@/services/oauth-account", () => ({ findOrCreateOAuthUser: vi.fn() }));
vi.mock("@/services/invites", () => ({ isFirstReturn: () => false, creditInviteOnReturn: vi.fn() }));
// Komponenten ritar ingenting, så krokarna räcker: ett anrop = en montering.
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useEffect: (run: () => void) => run(),
  useRef: (current: unknown) => ({ current }),
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));
// next-intl bryter på Nodes modulupplösning här, och språket har inget med sessionen att göra.
vi.mock("next-intl/middleware", async () => {
  const { NextResponse } = await import("next/server");
  return { default: () => () => NextResponse.next() };
});
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh: m.refresh }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: m.toast }) }));

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { middleware } from "@/middleware";
import { apiFetch } from "@/lib/client-api";
import { setAuthHint } from "@/lib/auth-hint";
import { GUEST_COLLECTION_KEY } from "@/lib/guest-collection";
import { GuestCollectionImport } from "@/components/features/guest-collection-import";

const SECRET = "test-secret-for-revoked-flow";
const NAME = "next-auth.session-token";
const HOUR = 60 * 60 * 1000;
const ORIGIN = "https://scoutr.test";

const row = {
  id: "u1",
  role: "USER",
  planTier: "PREMIUM",
  bonusProUntil: null,
  stripeProUntil: null,
  onboardingCompleted: true,
  lastSeenAt: new Date(),
  appPlatform: null,
  sessionsValidFrom: null as Date | null,
};
/** Som en token från före ändringen: id men inget `loginAt`, senast avstämd för en timme sedan. */
const oldToken = { ...row, lastSeenAt: undefined, sessionsValidFrom: undefined, name: "Anna", refreshedAt: Date.now() - HOUR };
const cookieFor = (token: object) => encode({ token: token as JWT, secret: SECRET });

// ---------- webbläsaren ----------
let jar: Map<string, string>;
let path: string;
let navigations: string[];
let calls: string[];
let pending: number;
let offline: boolean;

const store = new Map<string, string>();
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

function applySetCookie(header: string): void {
  const [pair, ...attrs] = header.split(";").map((s) => s.trim());
  const eq = pair.indexOf("=");
  const name = pair.slice(0, eq);
  if (attrs.some((a) => /^max-age=0$/i.test(a))) jar.delete(name);
  else jar.set(name, decodeURIComponent(pair.slice(eq + 1)));
}

/** Äkta NextAuth-läsning av burken. `write` = /api/auth/session, den enda som får skriva cookien. */
async function serverSession(write: boolean) {
  const set: string[] = [];
  const res = { getHeader: () => set, setHeader: (_: string, v: string[]) => void set.splice(0, set.length, ...v) };
  const req = { headers: {}, cookies: Object.fromEntries(jar) };
  const session = await (getServerSession as (...a: unknown[]) => Promise<unknown>)(req, res, authOptions);
  if (write) set.forEach(applySetCookie);
  return session;
}

async function fakeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  pending++;
  try {
    calls.push(`${init.method ?? "GET"} ${url}`);
    if (offline && url === "/api/auth/session") throw new TypeError("Load failed");
    const session = await serverSession(url === "/api/auth/session");
    if (url === "/api/auth/session") return Response.json(session ?? {});
    return session ? Response.json({ id: "ny" }, { status: 201 }) : Response.json({ error: "x" }, { status: 401 });
  } finally {
    pending--;
  }
}

async function idle(): Promise<void> {
  for (let quiet = 0; quiet < 3; quiet = pending === 0 ? quiet + 1 : 0) await new Promise((r) => setTimeout(r, 2));
}

/** En hel sidladdning: middleware, cookies, rot-layoutens import, och dit sidan sedan skickar oss. */
async function load(to: string): Promise<void> {
  navigations.push(to);
  if (navigations.length > 5) throw new Error(`omladdningsslinga: ${navigations.join(" → ")}`);
  path = to.split("?")[0];
  const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const res = await middleware(new NextRequest(ORIGIN + to, { headers: { cookie, "accept-language": "sv" } }));
  res.headers.getSetCookie().forEach(applySetCookie);
  const next = res.headers.get("location");
  if (next) return load(next.replace(ORIGIN, ""));
  const before = navigations.length;
  GuestCollectionImport();
  await idle();
  if (navigations.length > before) await load(navigations.pop()!);
}

const guestCards = () => JSON.parse(store.get(GUEST_COLLECTION_KEY) ?? "[]") as unknown[];
/** Det som får en sida att tro att någon är inloggad (NextAuths csrf-cookie räknas inte). */
const loginCookies = () => [...jar.keys()].filter((k) => k.startsWith(NAME) || k === "fo_auth");
const posts = () => calls.filter((c) => c === "POST /api/collection").length;

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = SECRET;
  jar = new Map();
  path = "/";
  navigations = [];
  calls = [];
  pending = 0;
  offline = false;
  store.clear();
  m.findUnique.mockReset().mockResolvedValue(row);
  m.toast.mockReset();
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubGlobal("document", {
    get cookie() {
      return [...jar].filter(([k]) => !k.includes("session-token")).map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(value: string) {
      applySetCookie(value);
    },
  });
  vi.stubGlobal("window", {
    localStorage,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    location: {
      get pathname() {
        return path;
      },
      get href() {
        return ORIGIN + path;
      },
      set href(to: string) {
        navigations.push(to);
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("telefonen vars lösenord återställts i en annan webbläsare", () => {
  const twoCards = JSON.stringify(
    ["a", "b"].map((id) => ({ id, cardId: `c-${id}`, name: "Eevee", condition: "NEAR_MINT", language: "EN", quantity: 1 }))
  );
  beforeEach(async () => {
    m.findUnique.mockResolvedValue({ ...row, sessionsValidFrom: new Date() });
    jar.set(NAME, await cookieFor(oldToken));
    jar.set("fo_auth", "1");
    store.set(GUEST_COLLECTION_KEY, twoCards);
  });

  it("inloggningssidan laddas EN gång, korten ligger kvar och nästa sida är rent utloggad", async () => {
    await load("/logga-in");
    expect(navigations).toEqual(["/logga-in"]);
    expect(posts()).toBe(1); // första 401 avslutar rundan
    expect(guestCards()).toHaveLength(2);
    expect(jar.has("fo_auth")).toBe(false);

    calls = [];
    await load("/logga-in");
    expect(loginCookies()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("korten flyttas när personen loggat in igen", async () => {
    await load("/logga-in");
    jar.set(NAME, await cookieFor({ ...oldToken, refreshedAt: Date.now(), loginAt: Date.now() }));
    setAuthHint(true);
    calls = [];
    await load("/samling");
    expect(posts()).toBe(2);
    expect(guestCards()).toHaveLength(0);
    expect(m.toast).toHaveBeenCalledTimes(1);
  });

  it("utan svar från /api/auth/session: fortfarande ingen omladdning, hur många gånger sidan än öppnas", async () => {
    offline = true;
    for (let i = 0; i < 3; i++) {
      navigations = [];
      await load("/logga-in");
      expect(navigations).toEqual(["/logga-in"]);
    }
    expect(guestCards()).toHaveLength(2);
  });

  it("ett annat anrop på en annan sida leder till inloggningen en gång, och där är cookien borta", async () => {
    store.clear();
    path = "/produkter";
    await expect(apiFetch("/api/portfolios")).rejects.toThrow("Du måste vara inloggad.");
    expect(calls).toEqual(["GET /api/portfolios", "GET /api/auth/session"]);
    expect(navigations).toEqual(["/logga-in?callbackUrl=%2Fprodukter"]);
    await load(navigations.pop()!);
    expect(navigations).toHaveLength(1);
    expect(loginCookies()).toEqual([]);
  });
});

describe("apiFetch vid 401", () => {
  it.each(["/logga-in", "/en/logga-in"])("på %s laddas sidan aldrig om", async (at) => {
    path = at;
    await expect(apiFetch("/api/portfolios")).rejects.toThrow();
    expect(navigations).toEqual([]);
  });

  it("samtidiga 401 delar ett sessionsanrop, och utan nät går vägen till inloggningen ändå", async () => {
    path = "/bevakningar";
    offline = true;
    jar.set("fo_auth", "1");
    await Promise.allSettled([apiFetch("/api/a"), apiFetch("/api/b"), apiFetch("/api/c")]);
    expect(calls.filter((c) => c.endsWith("/api/auth/session"))).toHaveLength(1);
    expect(navigations[0]).toBe("/logga-in?callbackUrl=%2Fbevakningar");
    expect(jar.get("fo_auth")).toBe("1"); // inget svar säger ingenting om inloggningen
  });

  it("en levande inloggning rörs inte av ett ensamt 401", async () => {
    jar.set(NAME, await cookieFor(oldToken));
    jar.set("fo_auth", "1");
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url === "/api/a" ? Promise.resolve(new Response("{}", { status: 401 })) : fakeFetch(url, init)
    );
    await expect(apiFetch("/api/a")).rejects.toThrow();
    expect(jar.get("fo_auth")).toBe("1");
    expect(await decode({ token: jar.get(NAME), secret: SECRET })).toMatchObject({ id: "u1" });
  });
});

describe("middleware", () => {
  const run = async (to: string, cookies: Record<string, string>) => {
    const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await middleware(new NextRequest(ORIGIN + to, { headers: { cookie, "accept-language": "sv" } }));
    return { res, set: res.headers.getSetCookie() };
  };
  const cleared = (set: string[], name: string) => set.filter((c) => c.startsWith(`${name}=;`) && /Max-Age=0/i.test(c));
  const revoked = () => cookieFor({ revoked: true });
  afterEach(() => {
    delete process.env.NEXTAUTH_URL;
  });

  it("återkallad ⇒ skyddad sida skickar till inloggningen och tar bort båda cookies", async () => {
    const { res, set } = await run("/bevakningar", { [NAME]: await revoked(), fo_auth: "1" });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/logga-in?callbackUrl=%2Fbevakningar`);
    expect(cleared(set, NAME)).toHaveLength(1);
    expect(cleared(set, "fo_auth")).toHaveLength(1);
  });

  it.each(["/logga-in", "/en/logga-in", "/produkter"])("återkallad ⇒ %s visas och cookien förnyas inte", async (to) => {
    const { res, set } = await run(to, { [NAME]: await revoked(), fo_auth: "1" });
    expect(res.headers.get("location")).toBeNull();
    expect(set.filter((c) => c.startsWith(NAME))).toEqual(cleared(set, NAME));
    expect(cleared(set, NAME)).toHaveLength(1);
    expect(cleared(set, "fo_auth")).toHaveLength(1);
  });

  it("det säkra namnet raderas med Secure, annars behåller webbläsaren cookien", async () => {
    process.env.NEXTAUTH_URL = ORIGIN;
    const { set } = await run("/logga-in", { [`__Secure-${NAME}`]: await revoked() });
    const [gone] = cleared(set, `__Secure-${NAME}`);
    expect(gone).toMatch(/Secure/);
    expect(gone).toMatch(/Path=\//);
  });

  it("alla delar av en chunkad återkallad cookie raderas", async () => {
    const value = await revoked();
    const { set } = await run("/logga-in", { [`${NAME}.0`]: value.slice(0, 50), [`${NAME}.1`]: value.slice(50) });
    expect(cleared(set, `${NAME}.0`)).toHaveLength(1);
    expect(cleared(set, `${NAME}.1`)).toHaveLength(1);
  });

  it("en gammal token utan loginAt är inloggad som förut", async () => {
    const value = await cookieFor(oldToken);
    const open = await run("/bevakningar", { [NAME]: value, fo_auth: "1" });
    expect(open.res.headers.get("location")).toBeNull();
    expect(open.set).toEqual([]);
    // En hint som webbläsaren kapat sätts tillbaka.
    expect((await run("/produkter", { [NAME]: value })).set.join()).toContain("fo_auth=1");
  });

  it("en cookie som inte går att läsa behandlas som förut: den rörs inte", async () => {
    const open = await run("/produkter", { [NAME]: "skräp", fo_auth: "1" });
    expect(open.set).toEqual([]);
    const guarded = await run("/bevakningar", { [NAME]: "skräp", fo_auth: "1" });
    expect(guarded.res.headers.get("location")).toContain("/logga-in");
    expect(guarded.set.some((c) => c.startsWith(NAME))).toBe(false);
  });
});
