/**
 * Mer-sidan ritar skalet ur cookien men får aldrig läsa databasen på cookiens id (2026-12-24):
 * en kopierad cookie visade annars kontots uppgifter långt efter ett återställt lösenord.
 */
import * as React from "react";
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), read: vi.fn() }));
// `cache` finns bara i Reacts serverbygge.
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), cache: (fn: unknown) => fn }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k, getLocale: async () => "sv" }));
vi.mock("@/lib/auth", () => ({ auth: m.auth, hasRole: () => false }));
vi.mock("@/lib/session-lite", () => ({
  readSessionLite: async () => ({ id: "cookie-id", name: "Anna", role: "USER", email: "a@b.se", isPro: true }),
}));
const read = (value: unknown) => async (arg: unknown) => {
  m.read(typeof arg === "string" ? arg : JSON.stringify(arg));
  return value;
};
vi.mock("@/lib/db", () => ({ prisma: { user: { findUnique: read(null) }, watchlistItem: { count: read(1) } } }));
vi.mock("@/services/achievements", () => ({ listUserAchievements: read([]) }));
vi.mock("@/services/scanner", () => ({ getScannerQuota: read({ remaining: 1, limit: 30 }) }));
vi.mock("@/services/grading", () => ({ getGradingQuota: read({ remaining: 1, limit: 3 }), premiumMonthlyLimit: () => 50 }));
vi.mock("@/services/chat", () => ({ unreadConversationCount: read(0) }));
vi.mock("@/services/invites", () => ({ getInviteStatus: read({ progress: 0, required: 3, earned: false }) }));
vi.mock("@/lib/community-v2-server", () => ({ communityV2Request: async () => true }));
for (const f of ["logout-button", "guest-more", "pro-upsell-button", "more-ui"]) {
  vi.doMock(`@/app/[locale]/(mer)/mer/${f}`, () => new Proxy({}, { has: () => true, get: (_, k) => (k === "then" ? undefined : () => null) }));
}

/** Allt som står bakom en <Suspense> — det är där sidan väntar på databasen. */
function suspended(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(suspended);
  const el = node as ReactElement<Record<string, ReactNode>> | null;
  if (!el || typeof el !== "object" || !el.props) return [];
  if (el.type === React.Suspense) return [el.props.children as ReactElement];
  return Object.values(el.props).flatMap(suspended);
}
const renderAll = async () => {
  const { default: MerPage } = await import("@/app/[locale]/(mer)/mer/page");
  const parts = suspended(await MerPage());
  return Promise.allSettled(parts.map((p) => (p.type as (props: unknown) => Promise<unknown>)(p.props)));
};

beforeEach(() => {
  vi.stubGlobal("React", React); // vitest kompilerar JSX till React.createElement
  m.auth.mockReset();
  m.read.mockReset();
});

describe("Mer-sidans uppgifter ur databasen", () => {
  it("ingen färsk session ⇒ ingen läsning alls, och vidare till inloggningen", async () => {
    m.auth.mockResolvedValue(null);
    const parts = await renderAll();
    expect(parts).toHaveLength(4);
    for (const part of parts) {
      expect(part).toMatchObject({ status: "rejected", reason: { digest: expect.stringContaining("/logga-in") } });
    }
    expect(m.read).not.toHaveBeenCalled();
  });

  it("med session läses den färska sessionens konto, aldrig cookiens", async () => {
    m.auth.mockResolvedValue({ user: { id: "fresh-id", role: "USER", isPro: true } });
    const parts = await renderAll();
    expect(parts.map((part) => part.status)).toEqual(Array(4).fill("fulfilled"));
    expect(m.read.mock.calls.length).toBeGreaterThanOrEqual(8);
    for (const [arg] of m.read.mock.calls) {
      expect(arg).toContain("fresh-id");
      expect(arg).not.toContain("cookie-id");
    }
  });
});
