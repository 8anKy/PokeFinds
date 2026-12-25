/**
 * Blockering stoppar även svar i forumet. Rutten skickar texten som push till trådskaparen,
 * så utan spärren nådde den blockerade fortfarande blockerarens låsskärm.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiErrorKeyFor } from "@/lib/api-error-i18n";

const m = vi.hoisted(() => ({ block: vi.fn(), transaction: vi.fn(), push: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/db", () => ({
  prisma: {
    communityPost: {
      findUnique: async () => ({ id: "p1", isHidden: false, userId: "ada", title: "Pulls", group: null }),
      update: vi.fn(),
    },
    comment: { create: vi.fn() },
    userBlock: { findFirst: m.block },
    $transaction: m.transaction,
  },
}));
vi.mock("@/lib/auth", () => {
  const user = async () => ({ id: "bo", role: "USER", planTier: "FREE" });
  return { auth: vi.fn(), hasRole: () => false, requireUser: user, requireEntitledUser: user, AuthError: class extends Error {} };
});
vi.mock("@/lib/object-storage", () => ({ imageUrls: async () => [] }));
vi.mock("@/lib/community-v2-server", () => ({ assertCommunityV2: async () => {} }));
vi.mock("@/lib/forum-rules", () => ({ assertForumRulesAccepted: async () => {}, logModerationEvent: vi.fn() }));
vi.mock("@/lib/push-to-user", () => ({ pushToUser: m.push }));
vi.mock("@/services/streak", () => ({ recordActivity: async () => null, withStreak: (r: Response) => r }));

import { POST } from "@/app/api/community/posts/[id]/comments/route";

const comment = () =>
  POST(new Request("http://test.local/api", { method: "POST", body: JSON.stringify({ content: "Hej där" }) }), {
    params: Promise.resolve({ id: "p1" }),
  });

beforeEach(() => {
  m.block.mockReset().mockResolvedValue(null);
  m.push.mockReset().mockResolvedValue(undefined);
  m.transaction.mockReset().mockResolvedValue([
    { id: "c1", content: "Hej där", createdAt: new Date(), user: { id: "bo", name: "Bo", avatarUrl: null, reputationScore: 0 } },
  ]);
});

describe("svar i en tråd av någon man har en blockering med", () => {
  it("nekas: inget svar sparas och ingen push går ut", async () => {
    m.block.mockResolvedValue({ blockerId: "ada" });
    const res = await comment();
    expect(res.status).toBe(403);
    expect(m.transaction).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
    // Kollen går åt båda hållen.
    expect(m.block.mock.calls[0][0].where.OR).toEqual([
      { blockerId: "bo", blockedId: "ada" },
      { blockerId: "ada", blockedId: "bo" },
    ]);
  });

  it("varken texten eller koden avslöjar blockeringen", async () => {
    m.block.mockResolvedValue({ blockerId: "ada" });
    const body = (await (await comment()).json()) as { error: string; code: string };
    expect(body.error).toBe("Det går inte att svara på den här tråden.");
    expect(body.code).toBe(apiErrorKeyFor(body.error));
    expect(`${body.error} ${body.code}`).not.toMatch(/block/i);
  });

  it("utan blockering sparas svaret och trådskaparen får sin push", async () => {
    expect((await comment()).status).toBe(201);
    expect(m.transaction).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledWith("ada", expect.objectContaining({ body: "Hej där" }));
  });
});
