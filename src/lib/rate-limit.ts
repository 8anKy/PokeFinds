/**
 * Enkel rate limiting. Använder Redis om tillgänglig, annars in-memory.
 * In-memory fungerar för en enskild instans (dev/MVP).
 */
import { getRedis } from "@/lib/queue";

const memory = new Map<string, { count: number; resetAt: number }>();

/** Längre nycklar än så här lagras som hash. Nyckeln bär ofta indata (e-post, enhets-id). */
const MAX_KEY_LENGTH = 200;

/**
 * ⛔ Web Crypto, aldrig `import crypto`: en statisk crypto-import fäller `next build`
 * om filen någon gång hamnar i edge-bundlen (se lib/ses.ts).
 */
async function boundedKey(key: string): Promise<string> {
  if (key.length <= MAX_KEY_LENGTH) return key;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const SWEEP_INTERVAL_MS = 60_000;
let lastSweepAt = 0;

/**
 * Utgångna räknare slängs, högst en gång i minuten. Förut togs en nyckel bara bort när
 * SAMMA nyckel kom tillbaka, så påhittade nycklar låg kvar tills processen startade om.
 * ⛔ Kasta aldrig en räknare som fortfarande gäller (t.ex. "äldst först" vid ett tak):
 * då räcker det att fylla minnet med skräp för att nollställa `login-fail:`-räknarna.
 */
function sweepExpired(now: number) {
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  memory.forEach((entry, key) => {
    if (entry.resetAt < now) memory.delete(key);
  });
}

/** Bara för testerna: hur många räknare som ligger i minnet. */
export function _memorySize(): number {
  return memory.size;
}

// Nedgraderingen Redis → in-memory får aldrig ske TYST i prod: per-instans-räknare
// nollas vid varje deploy och delas inte mellan instanser (brute force-skyddet
// försvagas). En rad per process räcker — inte en per anrop.
let warnedDegraded = false;
function warnDegraded(err: unknown) {
  if (warnedDegraded) return;
  warnedDegraded = true;
  console.error("[rate-limit] Redis onåbar — degraderar till in-memory (per instans):", err);
}

export async function rateLimit(
  rawKey: string,
  limit: number,
  windowMs: number
): Promise<{ ok: boolean; remaining: number }> {
  const key = await boundedKey(rawKey);
  const redis = getRedis();
  if (redis) {
    try {
      const redisKey = `ratelimit:${key}`;
      const count = await redis.incr(redisKey);
      if (count === 1) await redis.pexpire(redisKey, windowMs);
      return { ok: count <= limit, remaining: Math.max(0, limit - count) };
    } catch (err) {
      // Redis konfigurerad men onåbar (servern nere) → degradera graciöst till
      // in-memory istället för att 500:a. Per-instans, men funktionellt i dev.
      warnDegraded(err);
    }
  }
  // In-memory fallback
  const now = Date.now();
  sweepExpired(now);
  const entry = memory.get(key);
  if (!entry || entry.resetAt < now) {
    memory.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, remaining: limit - 1 };
  }
  entry.count++;
  return { ok: entry.count <= limit, remaining: Math.max(0, limit - entry.count) };
}

/** Läser räknaren UTAN att öka den (för "räkna bara misslyckanden"-mönster). */
export async function peekRateLimit(rawKey: string): Promise<number> {
  const key = await boundedKey(rawKey);
  const redis = getRedis();
  if (redis) {
    try {
      const v = await redis.get(`ratelimit:${key}`);
      return v ? parseInt(v, 10) : 0;
    } catch {
      // faller igenom till in-memory
    }
  }
  const entry = memory.get(key);
  if (!entry || entry.resetAt < Date.now()) return 0;
  return entry.count;
}

/** Nollställer en räknare (t.ex. lyckad inloggning rensar misslyckade försök). */
export async function clearRateLimit(rawKey: string): Promise<void> {
  const key = await boundedKey(rawKey);
  const redis = getRedis();
  if (redis) {
    try {
      await redis.del(`ratelimit:${key}`);
      return;
    } catch {
      // faller igenom till in-memory
    }
  }
  memory.delete(key);
}
