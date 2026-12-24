/**
 * Tester för graderingens kvotlogik (FREE 3/mån, PREMIUM 15/mån) och plan→modell-val.
 * Prisma och adaptern mockas via GRADING_PROVIDER=mock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const count = vi.fn();
const create = vi.fn();
const update = vi.fn();
const findUser = vi.fn();

vi.mock("@/lib/db", () => ({
  prisma: {
    gradingJob: {
      count: (...a: unknown[]) => count(...a),
      create: (...a: unknown[]) => create(...a),
      update: (...a: unknown[]) => update(...a),
    },
    user: { findUnique: (...a: unknown[]) => findUser(...a) },
  },
}));

import {
  freeMonthlyLimit,
  getGradingQuota,
  runGradingJob,
} from "@/services/grading";

beforeEach(() => {
  count.mockReset();
  create.mockReset();
  update.mockReset();
  findUser.mockReset();
  findUser.mockResolvedValue({ trialEndsAt: null });
  process.env.GRADING_PROVIDER = "mock";
  delete process.env.GRADING_FREE_MONTHLY_LIMIT;
  delete process.env.GRADING_PREMIUM_MONTHLY_LIMIT;
});

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("freeMonthlyLimit", () => {
  it("läser GRADING_FREE_MONTHLY_LIMIT", () => {
    process.env.GRADING_FREE_MONTHLY_LIMIT = "7";
    expect(freeMonthlyLimit()).toBe(7);
  });

  it("faller tillbaka på 3 vid ogiltigt värde", () => {
    process.env.GRADING_FREE_MONTHLY_LIMIT = "noll";
    expect(freeMonthlyLimit()).toBe(3);
  });
});

describe("getGradingQuota", () => {
  it("PREMIUM = 15/mån default", async () => {
    count.mockResolvedValue(4);
    const q = await getGradingQuota("u1", "PREMIUM");
    expect(q).toEqual({ used: 4, limit: 15, remaining: 11, isPremium: true, trialing: false });
  });

  it("FREE = 3/mån default, räknar månadens jobb", async () => {
    count.mockResolvedValue(2);
    const q = await getGradingQuota("u1", "FREE");
    expect(q).toEqual({ used: 2, limit: 3, remaining: 1, isPremium: false, trialing: false });
  });

  it("räknar bara denna månads icke-misslyckade jobb", async () => {
    count.mockResolvedValue(0);
    await getGradingQuota("u1", "FREE");
    const where = count.mock.calls[0][0].where;
    expect(where.status).toEqual({ not: "FAILED" });
    const expected = new Date();
    expected.setUTCDate(1);
    expected.setUTCHours(0, 0, 0, 0);
    expect((where.createdAt.gte as Date).getTime()).toBe(expected.getTime());
  });
});

describe("runGradingJob", () => {
  it("blockerar FREE-användare som nått månadsgränsen (429)", async () => {
    count.mockResolvedValue(3);
    await expect(
      runGradingJob("u1", "FREE", PNG, PNG)
    ).rejects.toMatchObject({ status: 429 });
    expect(create).not.toHaveBeenCalled();
  });

  it("blockerar även PREMIUM vid månadsgränsen (429)", async () => {
    count.mockResolvedValue(15);
    await expect(
      runGradingJob("u1", "PREMIUM", PNG, PNG)
    ).rejects.toMatchObject({ status: 429 });
    expect(create).not.toHaveBeenCalled();
  });

  it("kör graderingen och markerar jobbet COMPLETED under gränsen", async () => {
    count.mockResolvedValue(0);
    create.mockResolvedValue({ id: "j1", status: "RUNNING" });
    update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: "j1", ...data })
    );

    const { job } = await runGradingJob("u1", "FREE", PNG, PNG);

    expect(create).toHaveBeenCalledOnce();
    expect(job.status).toBe("COMPLETED");
    expect(typeof job.overallGrade).toBe("number");
  });
});

describe("taken som inte går att smita förbi", () => {
  /** Månadskvoten filtrerar på status, dygnstaket räknar allt — skilj dem åt på det. */
  const counts = (month: number, day: number) =>
    count.mockImplementation(async ({ where }: { where: { status?: unknown } }) => (where.status ? month : day));

  beforeEach(() => {
    create.mockResolvedValue({ id: "j1", status: "RUNNING" });
    update.mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: "j1", ...data }));
  });

  it("parallella graderingar från samma konto: bara en går igenom", async () => {
    counts(2, 1);
    const all = await Promise.allSettled(Array.from({ length: 10 }, () => runGradingJob("u1", "FREE", PNG, PNG)));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect((all[1] as PromiseRejectedResult).reason).toMatchObject({
      status: 429,
      message: "En gradering pågår redan. Vänta tills den är klar.",
    });
  });

  it("låset släpps när graderingen är klar, även efter ett fel, och gäller bara kontot", async () => {
    counts(0, 1);
    create.mockRejectedValueOnce(new Error("databasen svarade inte"));
    await expect(runGradingJob("u1", "FREE", PNG, PNG)).rejects.toThrow("databasen svarade inte");
    const [a, b] = await Promise.all([runGradingJob("u1", "FREE", PNG, PNG), runGradingJob("u2", "FREE", PNG, PNG)]);
    expect([a.job.status, b.job.status]).toEqual(["COMPLETED", "COMPLETED"]);
  });

  it("misslyckade försök räknas i dygnstaket: 10 gratis, 25 för Pro", async () => {
    for (const [tier, max] of [["FREE", 10], ["PREMIUM", 25]] as const) {
      update.mockClear();
      counts(0, max);
      expect((await runGradingJob("u1", tier, PNG, PNG)).job.status).toBe("COMPLETED");
      counts(0, max + 1);
      await expect(runGradingJob("u1", tier, PNG, PNG)).rejects.toMatchObject({
        status: 429,
        message: "Du har graderat för många kort i dag. Försök igen i morgon.",
      });
      // Det nekade försöket står inte kvar som pågående.
      expect(update.mock.calls.at(-1)![0].data.status).toBe("FAILED");
    }
    const day = count.mock.calls.map((c) => c[0].where).find((w) => !w.status);
    expect(day.createdAt.gte.toISOString()).toMatch(/T00:00:00\.000Z$/);
  });
});

describe("en modell som aldrig svarar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(["gemini", "claude"])("%s: anropet avbryts efter 120 s, felet är begripligt och kontots lås släpps", async (provider) => {
    vi.stubEnv("GEMINI_API_KEY", "test");
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    process.env.GRADING_PROVIDER = provider;
    count.mockResolvedValue(0);
    create.mockResolvedValue({ id: "j1", status: "RUNNING" });
    update.mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: "j1", ...data }));
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal);
    const fetchMock = vi.fn(
      (_url: unknown, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason ?? new Error("aborted")));
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = runGradingJob("u1", "PREMIUM", PNG, PNG);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await expect(runGradingJob("u1", "PREMIUM", PNG, PNG)).rejects.toMatchObject({ status: 429 });

    clock.abort(new DOMException("tiden är ute", "TimeoutError"));
    await expect(first).rejects.toMatchObject({ status: 502, message: "Graderingen kunde inte tolkas. Försök igen." });
    expect(timeout).toHaveBeenCalledWith(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1); // SDK:n försöker inte igen efter avbrottet
    expect(update.mock.calls.at(-1)![0].data.status).toBe("FAILED");

    process.env.GRADING_PROVIDER = "mock";
    expect((await runGradingJob("u1", "PREMIUM", PNG, PNG)).job.status).toBe("COMPLETED");
  });
});

describe("provperioden (2026-10-19)", () => {
  it("ger Pro men gratiskvoten för gradering", async () => {
    findUser.mockResolvedValue({ trialEndsAt: new Date(Date.now() + 5 * 864e5) });
    count.mockResolvedValue(0);
    const q = await getGradingQuota("u1", "PREMIUM");
    expect(q.trialing).toBe(true);
    expect(q.limit).toBe(freeMonthlyLimit());
  });
  it("en avslutad provperiod ger full Pro-kvot", async () => {
    findUser.mockResolvedValue({ trialEndsAt: new Date(Date.now() - 864e5) });
    count.mockResolvedValue(0);
    const q = await getGradingQuota("u1", "PREMIUM");
    expect(q.trialing).toBe(false);
    expect(q.limit).toBeGreaterThan(freeMonthlyLimit());
  });
});
