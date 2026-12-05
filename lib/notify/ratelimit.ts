// Per-phone rate limit, stored in Mongo so it holds across serverless instances.
import { deps } from "@/lib/payout/deps";

type Hit = { key: string; at: Date };

let indexed: Promise<unknown> | null = null;

/**
 * Record a hit for `key` and say whether it's still within `limit` per `windowMs`.
 * Fails open if the db is down: rate limiting must never be the thing that breaks payouts,
 * and every payout is separately protected by the ledger's idempotency key + daily cap.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<{ ok: boolean; count: number }> {
  try {
    const col = (await deps.db()).collection<Hit>("rate_limits");
    indexed ??= col.createIndex({ at: 1 }, { expireAfterSeconds: 3600 }).catch(() => null);
    const now = deps.now();
    await col.insertOne({ key, at: now });
    const count = await col.countDocuments({ key, at: { $gt: new Date(now.getTime() - windowMs) } });
    return { ok: count <= limit, count };
  } catch (err) {
    console.error("[ratelimit] failed open", err);
    return { ok: true, count: 0 };
  }
}

export const SMS_LIMIT = { limit: 10, windowMs: 60_000 }; // inbound texts per phone per minute
export const CHARGE_LIMIT = { limit: 30, windowMs: 60_000 }; // charges per phone per minute
