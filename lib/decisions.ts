// Adapter: our ScoreResult -> agent-a's Decision, saved to the "decisions" collection
// that the dashboard reads. Our own "scores" collection is unchanged.
//
// Database: agent-a's lib/db.ts uses the db name in MONGODB_URI, else "reimburse".
// We write decisions there (override with DECISIONS_DB) so the dashboard sees them,
// while our charges/scores stay in MONGODB_DB ("expense_agent").
import { getClient } from "./db";
import type { Decision, ScoreResult } from "./types";

export function toDecision(r: ScoreResult, source: NonNullable<Decision["source"]>): Decision {
  return {
    transactionId: r.chargeId,
    employeeId: r.employeeId,
    tier: r.bucket,
    score: r.score,
    reason: r.reasons.join("; "),
    signals: [...r.reasons],
    createdAt: r.scoredAt,
    source,
  };
}

export async function decisionsCollection() {
  const client = await getClient();
  if (!client) return null;
  return client.db(process.env.DECISIONS_DB || "reimburse").collection<Decision>("decisions");
}

/**
 * Upsert by transactionId. createdAt is only set on insert, and paidAt/amountPaid
 * (written by payout) are never touched. Returns false if Mongo isn't configured.
 */
export async function saveDecision(r: ScoreResult, source: NonNullable<Decision["source"]>): Promise<boolean> {
  const col = await decisionsCollection();
  if (!col) return false;
  const { createdAt, ...rest } = toDecision(r, source);
  await col.updateOne({ transactionId: rest.transactionId }, { $set: rest, $setOnInsert: { createdAt } }, { upsert: true });
  return true;
}
