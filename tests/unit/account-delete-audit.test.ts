/**
 * Raderat konto: Discord-id:t får inte ligga kvar i AuditLog, men betalningshistoriken
 * (user.plan.*) ska stå kvar.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ order: [] as string[], auditDelete: vi.fn(), userDelete: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "u1" }), AuthError: class extends Error {} }));
vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findUnique: async () => ({ discordUserId: "123456", stripeSubscriptionId: null }), delete: m.userDelete },
    auditLog: { deleteMany: m.auditDelete },
    offerReport: { updateMany: vi.fn() },
    productReport: { updateMany: vi.fn() },
    communityStoreReport: { findMany: async () => [] },
    communityPost: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/discord-store-report", () => ({ deleteStoreReportFromDiscord: vi.fn() }));
vi.mock("@/lib/discord-market", () => ({ deleteMarketPostsFromDiscord: vi.fn() }));
vi.mock("@/lib/object-storage", () => ({ deleteUserImages: vi.fn(), deleteUserScanPhotos: vi.fn() }));
vi.mock("@/services/discord-sync", () => ({ revokeDiscordRoles: vi.fn() }));
vi.mock("@/services/portfolios", () => ({ setAllPortfoliosPublic: vi.fn() }));
vi.mock("@/lib/tradera-seller-items", () => ({ TRADERA_SELLER_ITEMS_TAG: "t" }));
vi.mock("@/app/api/community/_shared/revalidate", () => ({ revalidateForum: vi.fn() }));

import { DELETE } from "@/app/api/users/me/route";

beforeEach(() => {
  m.order.length = 0;
  m.auditDelete.mockReset().mockImplementation(async () => void m.order.push("audit"));
  m.userDelete.mockReset().mockImplementation(async () => void m.order.push("user"));
});

describe("DELETE /api/users/me", () => {
  it("raderar kontots Discord-rader i AuditLog före kontot, och bara dem", async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(m.auditDelete).toHaveBeenCalledTimes(1);
    expect(m.auditDelete).toHaveBeenCalledWith({
      where: {
        entityType: "User",
        entityId: "u1",
        action: { in: ["user.discord.linked", "user.discord.unlinked"] },
      },
    });
    expect(m.order).toEqual(["audit", "user"]);
  });
});
