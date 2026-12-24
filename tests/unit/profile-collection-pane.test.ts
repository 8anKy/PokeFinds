/**
 * Profilens Portfölj-flik. En besökare får en egen, kapad läsning: förut lästes hela samlingen (upp till 20 000
 * poster med anteckningar) för varje visning, och några samtidiga visningar fyllde webbprocessens minne.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import type { ReactNode } from "react";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  values: vi.fn(),
  slugs: vi.fn(),
  queryRaw: vi.fn(),
  findMany: vi.fn(),
  binders: vi.fn(),
  rateLimit: vi.fn(),
  grid: () => null,
  empty: () => null,
}));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: m.queryRaw, collectionItem: { findMany: m.findMany } } }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit }));
vi.mock("@/services/collection", () => ({
  listCollection: m.list,
  valueCollectionItems: m.values,
  cheapestProductSlugByCard: m.slugs,
}));
vi.mock("@/services/portfolios", () => ({ listPortfolios: m.binders, listPublicPortfolios: m.binders }));
vi.mock("next/headers", () => ({ headers: () => new Headers({ "x-forwarded-for": "81.230.40.9" }) }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (k: string, v?: { count?: number }) => (v?.count != null ? `${k}:${v.count}` : k),
}));
vi.mock("@/components/ui/button", () => ({ LinkButton: () => null }));
vi.mock("@/components/ui/empty-state", () => ({ EmptyState: m.empty }));
vi.mock("@/components/ui/icons", () => ({ IconCards: () => null, IconLock: () => null }));
vi.mock("@/app/[locale]/(marketing)/profil/[id]/profile-collection-grid", () => ({ ProfileCollectionGrid: m.grid }));

import { PortfolioPane } from "@/app/[locale]/(marketing)/profil/[id]/portfolio-pane";
import type { ProfileCollectionCell } from "@/app/[locale]/(marketing)/profil/[id]/profile-collection-grid";
import { PUBLIC_LOTS_READ } from "@/services/collection-public";

// Vitest översätter JSX till React.createElement; Next gör det åt sidan i drift.
vi.stubGlobal("React", React);

const EVIL = "https://evil.example/p.png";
const DEFAULT = { id: "b1", name: "Min samling", isDefault: true, isPublic: true };
const TRADES = { id: "b2", name: "Byten", isDefault: false, isPublic: true };

/** Rutnätens rutor och all text, ur elementträdet (rutnätet är en klientkomponent). */
function read(node: ReactNode, out = { cells: [] as ProfileCollectionCell[][], text: [] as string[] }) {
  if (Array.isArray(node)) node.forEach((n) => read(n, out));
  else if (typeof node === "string") out.text.push(node);
  else if (node && typeof node === "object" && "props" in node) {
    const props = node.props as { cells?: ProfileCollectionCell[]; title?: string; children?: ReactNode };
    if (node.type === m.grid) out.cells.push(props.cells!);
    else if (node.type === m.empty) out.text.push(props.title!);
    else read(props.children, out);
  }
  return out;
}
const pane = async (isOwnProfile: boolean) =>
  read(await PortfolioPane({ userId: "u1", canSee: true, isOwnProfile, userName: "Ada", askOwnerId: null }));

const row = (id: string, over = {}) => ({
  id, portfolioId: null, cardId: null, productId: `p-${id}`, quantity: 1, imageUrl: EVIL, condition: "NEAR_MINT",
  language: "EN", gradingCompany: null, grade: null, purchasePrice: null, estimatedValue: null, customTitle: null,
  notes: null, card: null, product: { id: `p-${id}`, title: `ETB ${id}`, slug: `etb-${id}`, imageUrl: "/katalog.png" },
  ...over,
});
const lot = (itemId: string, cells: number, over = {}) => ({ portfolioId: null, itemId, quantity: 1, cells, ...over });

beforeEach(() => {
  for (const fn of [m.list, m.values, m.slugs, m.queryRaw, m.findMany, m.binders, m.rateLimit]) fn.mockReset();
  m.binders.mockResolvedValue([DEFAULT]);
  m.values.mockResolvedValue(new Map());
  m.slugs.mockResolvedValue(new Map());
  m.rateLimit.mockResolvedValue({ ok: true, remaining: 1 });
});

describe("besökaren", () => {
  it("läser aldrig hela samlingen, och hämtar varken anteckningar eller egna bildadresser", async () => {
    m.queryRaw.mockResolvedValue([lot("a", 1)]);
    m.findMany.mockResolvedValue([row("a")]);
    await pane(false);
    expect(m.list).not.toHaveBeenCalled();
    expect(m.findMany).toHaveBeenCalledTimes(1);
    expect(m.findMany.mock.calls[0][0].where).toEqual({ id: { in: ["a"] } });
    expect(m.findMany.mock.calls[0][0].select).not.toHaveProperty("notes");
    expect(m.findMany.mock.calls[0][0].select).not.toHaveProperty("imageUrl");
  });

  it("frågan är begränsad: bara de offentliga pärmarna och ett tak per pärm", async () => {
    m.binders.mockResolvedValue([DEFAULT, TRADES]);
    m.queryRaw.mockResolvedValue([]);
    m.findMany.mockResolvedValue([]);
    await pane(false);
    const [strings, userId, where, limit] = m.queryRaw.mock.calls[0];
    expect(userId).toBe("u1");
    expect(where).toMatchObject({ text: '"portfolioId" IS NULL OR "portfolioId" = $1', values: ["b2"] });
    expect(limit).toBe(PUBLIC_LOTS_READ / 2);
    expect(strings.join("?")).toContain('WHERE "place" <= ?');
  });

  it("antalen gäller hela samlingen även när listan är kapad", async () => {
    m.binders.mockResolvedValue([DEFAULT, TRADES]);
    const many = Array.from({ length: 70 }, (_, i) => `a${i}`);
    m.queryRaw.mockResolvedValue([
      ...many.map((id) => lot(id, 15_000)),
      lot("b", 1, { portfolioId: "b2", quantity: 3 }),
    ]);
    m.findMany.mockResolvedValue([...many, "b"].map((id) => row(id)));
    const { cells, text } = await pane(false);
    expect(cells.map((c) => c.length)).toEqual([60, 1]);
    expect(cells[1][0]).toMatchObject({ itemId: "b", quantity: 3 });
    expect(text).toEqual(expect.arrayContaining(["itemsCount:15001", "itemsCount:15000", "itemsCount:1", "portfolioMore:14940"]));
  });

  it("mest värt först men aldrig ett belopp, och katalogbilden även för gamla rader", async () => {
    m.queryRaw.mockResolvedValue([lot("ny", 3), lot("dyr", 3), lot("flera", 3, { quantity: 4 })]);
    m.findMany.mockResolvedValue([row("ny"), row("dyr"), row("flera")]);
    m.values.mockResolvedValue(new Map([["dyr", 30_000], ["flera", 10_000]]));
    const { cells } = await pane(false);
    expect(cells[0].map((c) => c.itemId)).toEqual(["flera", "dyr", "ny"]);
    expect(cells[0].every((c) => c.unitValue === null && c.imageUrl === "/katalog.png")).toBe(true);
  });

  it("anteckningen läses bara för en post som saknar allt annat namn", async () => {
    m.queryRaw.mockResolvedValue([lot("eget", 3), lot("rad", 3), lot("a", 3)]);
    m.findMany.mockImplementation(async ({ select }: { select: { notes?: boolean } }) =>
      select.notes
        ? [{ id: "eget", notes: "Min blandade lot" }]
        : [row("eget", { product: null }), row("rad", { product: null, customTitle: "Pikachu Trophy" }), row("a")]
    );
    const { cells } = await pane(false);
    expect(cells[0].map((c) => c.name)).toEqual(["Min blandade lot", "Pikachu Trophy", "ETB a"]);
    expect(cells[0][0].imageUrl).toBeNull();
    expect(m.findMany.mock.calls[1][0].where).toEqual({ id: { in: ["eget"] } });
  });

  it("samtidiga visningar av samma profil delar en läsning; nästa visning läser på nytt", async () => {
    m.queryRaw.mockResolvedValue([lot("a", 1)]);
    m.findMany.mockResolvedValue([row("a")]);
    await Promise.all([pane(false), pane(false), pane(false)]);
    expect(m.queryRaw).toHaveBeenCalledTimes(1);
    await pane(false);
    expect(m.queryRaw).toHaveBeenCalledTimes(2);
  });

  it("över IP-taket läses ingenting", async () => {
    m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
    expect((await pane(false)).text).toEqual(["portfolioBusy"]);
    expect(m.binders).not.toHaveBeenCalled();
    expect(m.queryRaw).not.toHaveBeenCalled();
  });
});

describe("ägaren", () => {
  it("ser hela sin samling med värden, egen bild och hopslagna köp, utan IP-tak", async () => {
    m.rateLimit.mockResolvedValue({ ok: false, remaining: 0 });
    m.binders.mockResolvedValue([DEFAULT, { ...TRADES, isPublic: false }]);
    const same = { productId: "p-x", purchasePrice: 100 };
    m.list.mockResolvedValue([row("a", same), row("b", { ...same, purchasePrice: 200 }), row("c", { portfolioId: "b2" })]);
    m.values.mockResolvedValue(new Map([["a", 5_000], ["c", 7_000]]));
    const { cells, text } = await pane(true);
    expect(cells.map((s) => s.map((c) => [c.itemId, c.quantity, c.unitValue, c.imageUrl]))).toEqual([
      [["a", 2, 5_000, EVIL]],
      [["c", 1, 7_000, EVIL]],
    ]);
    expect(text.some((s) => /^170/.test(s))).toBe(true); // 2 × 50 kr + 70 kr
    expect(m.queryRaw).not.toHaveBeenCalled();
    expect(m.rateLimit).not.toHaveBeenCalled();
  });
});
