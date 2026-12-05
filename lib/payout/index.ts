import { usd } from "@/lib/notify/messages";
import { deps } from "./deps";
import {
  event,
  isDuplicateKey,
  ledger,
  newPayoutId,
  paidInWindow,
  type LedgerRow,
  type PolicySnapshot,
  type Rail,
} from "./ledger";
import { payWithStripe, stripeConfigured, type RailResult } from "./stripe";
import { payWithUsdc, usdcRecipient } from "./usdc";
import { mark } from "./timing";

export type { LedgerRow, PolicySnapshot } from "./ledger";

// Hard limits. In code on purpose: no env var, request or DB row can raise them.
export const AUTO_PAY_LIMIT = 100; // auto-pay only when amount < $100
export const DAILY_CAP = 400; // max per employee in any rolling 24h window, counted from the ledger

export type PayoutStatus = "paid" | "needs_approval" | "failed" | "rejected" | "in_progress";

export type PayoutResult = {
  id: string;
  status: PayoutStatus;
  amount: number;
  link?: string;
  reason?: string;
  rail?: Rail;
  /** true when this call found an existing row for the same idempotency key and moved no money */
  duplicate: boolean;
  row: LedgerRow;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function toResult(row: LedgerRow, duplicate: boolean): PayoutResult {
  const status: PayoutStatus =
    row.status === "pending" || row.status === "approved" || row.status === "paying" ? "in_progress" : row.status;
  return {
    id: row.id,
    status,
    amount: row.amount,
    link: row.link,
    reason: row.error ?? (row.status === "needs_approval" ? row.reason : undefined),
    rail: row.rail,
    duplicate,
    row,
  };
}

/**
 * Pay an employee back. Writes the ledger row first, then:
 * - amount >= $100 -> needs_approval (no money moves)
 * - would push them over $400 in 24h (from the ledger) -> needs_approval
 * - otherwise pays via USDC (if opted in) or Stripe test mode (or a logged mock with no keys)
 * Same idempotency key twice (default `tx:<transactionId>`) returns the first row, never pays again.
 */
export async function payout(
  employeeId: string,
  amount: number,
  opts: {
    transactionId?: string;
    idempotencyKey?: string;
    reason?: string;
    policy?: PolicySnapshot | null;
    /** policy flagged it (weekend, uncategorized...): park for a manager whatever the amount */
    requireApproval?: string;
  } = {},
): Promise<PayoutResult> {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error(`invalid payout amount: ${amount}`);
  amount = round2(amount);

  const col = await ledger();
  const now = deps.now().toISOString();
  const row: LedgerRow = {
    id: newPayoutId(),
    idempotencyKey: opts.idempotencyKey ?? (opts.transactionId ? `tx:${opts.transactionId}` : newPayoutId()),
    employeeId,
    transactionId: opts.transactionId,
    amount,
    reason: opts.reason ?? "reimbursement",
    policy: opts.policy ?? null,
    status: amount >= AUTO_PAY_LIMIT || opts.requireApproval ? "needs_approval" : "pending",
    createdAt: now,
    updatedAt: now,
    history: [],
  };
  if (opts.requireApproval && amount < AUTO_PAY_LIMIT) {
    row.reason = `${opts.reason ?? "reimbursement"} (policy flagged: ${opts.requireApproval})`;
    row.history.push(event("needs_approval", `policy flagged for review: ${opts.requireApproval}`));
  } else if (row.status === "needs_approval") {
    row.reason = `${opts.reason ?? "reimbursement"} (over the ${usd(AUTO_PAY_LIMIT)} auto-pay limit)`;
    row.history.push(event("needs_approval", `${usd(amount)} is at or over the ${usd(AUTO_PAY_LIMIT)} auto-pay limit`));
  } else {
    row.history.push(event("pending", `${usd(amount)} is under the ${usd(AUTO_PAY_LIMIT)} auto-pay limit; reserved against the daily cap`));
  }

  try {
    await col.insertOne({ ...row });
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    const existing = await col.findOne({ idempotencyKey: row.idempotencyKey });
    if (!existing) throw e;
    return toResult(existing, true);
  }

  if (row.status === "needs_approval") return toResult(row, false);

  // The row above is already counted, so two racing payouts can't both slip under the cap.
  const total = await paidInWindow(employeeId);
  if (total > DAILY_CAP) {
    const reason = `${opts.reason ?? "reimbursement"} (would make ${usd(total)} in 24h, over the ${usd(DAILY_CAP)} daily cap)`;
    const ev = event("needs_approval", `${usd(total)} in the last 24h would exceed the ${usd(DAILY_CAP)} daily cap`);
    await col.updateOne(
      { id: row.id, status: "pending" },
      { $set: { status: "needs_approval", reason, updatedAt: now }, $push: { history: ev } },
    );
    return toResult({ ...row, status: "needs_approval", reason, history: [...row.history, ev] }, false);
  }

  return execute(row.id);
}

/**
 * Move money for a ledger row that is `pending` (auto) or `approved` (manager).
 * The status flip to `paying` is atomic, so only one caller ever reaches the rail.
 */
export async function execute(payoutId: string): Promise<PayoutResult> {
  const col = await ledger();
  const claimed = await col.findOneAndUpdate(
    { id: payoutId, status: { $in: ["pending", "approved"] } },
    { $set: { status: "paying", updatedAt: deps.now().toISOString() }, $push: { history: event("paying", "sending money") } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const current = await col.findOne({ id: payoutId });
    if (!current) throw new Error(`no ledger row ${payoutId}`);
    return toResult(current, true);
  }

  const employee = await (await deps.collections()).employees.findOne({ id: claimed.employeeId });
  const usdcTo = usdcRecipient(employee as { payoutRail?: unknown; walletAddress?: unknown } | null);
  const rail: Rail = usdcTo ? "usdc" : stripeConfigured() ? "stripe" : "mock";

  try {
    let res: RailResult;
    if (rail === "usdc") {
      res = await payWithUsdc({ to: usdcTo!, amount: claimed.amount });
    } else if (rail === "stripe") {
      res = await payWithStripe({
        idempotencyKey: claimed.id,
        employeeId: claimed.employeeId,
        amount: claimed.amount,
        transactionId: claimed.transactionId,
      });
    } else {
      console.log(`[payout:mock] ${claimed.employeeId} <- ${usd(claimed.amount)} (${claimed.id})`);
      res = { externalId: `mock_${claimed.id}` };
    }
    const paidAt = deps.now().toISOString();
    if (claimed.transactionId) await mark(claimed.transactionId, "payout_sent");
    const set = {
      status: "paid" as const,
      rail,
      link: res.link,
      paidAt,
      updatedAt: paidAt,
      ...(rail === "usdc" ? { txHash: res.externalId } : { stripeId: res.externalId }),
    };
    const ev = event("paid", `${usd(claimed.amount)} sent via ${rail}${res.externalId ? ` (${res.externalId})` : ""}`);
    await col.updateOne({ id: claimed.id, status: "paying" }, { $set: set, $unset: { error: "" }, $push: { history: ev } });
    return toResult({ ...claimed, ...set, history: [...claimed.history, ev] }, false);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await col.updateOne(
      { id: claimed.id, status: "paying" },
      {
        $set: { status: "failed", rail, error, updatedAt: deps.now().toISOString() },
        $push: { history: event("failed", `${rail} error: ${error}`) },
      },
    );
    console.error(`[payout] ${claimed.id} failed`, err);
    return toResult({ ...claimed, status: "failed", rail, error }, false);
  }
}
