// Manager decisions on payouts over the hard limits. Used by the SMS webhook (manager replies
// Y/N) and by app/api/approve (dashboard buttons). Both end up in decide().
import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { deps } from "./deps";
import { event, ledger, type LedgerRow } from "./ledger";
import { execute, type PayoutResult } from "./index";
import { markPaid } from "./outcomes";
import { mark } from "./timing";

export type DecideResult =
  | { ok: true; decision: "approved"; payout: PayoutResult }
  | { ok: true; decision: "rejected"; row: LedgerRow }
  | { ok: false; error: string; status: number; row?: LedgerRow };

/** Latest payout waiting on this manager's phone. */
export async function pendingForManager(managerPhone: string): Promise<LedgerRow | null> {
  return (await ledger()).findOne({ managerPhone, status: "needs_approval" }, { sort: { createdAt: -1 } });
}

/** Everything a dashboard should show as waiting (plus failed ones that can be retried). */
export async function listPending(): Promise<LedgerRow[]> {
  return (await ledger())
    .find({ status: { $in: ["needs_approval", "failed"] } })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
}

/**
 * Approve or reject a payout. The status flip is atomic, so a double tap (SMS + dashboard,
 * or two Ys) decides once; the loser gets a 409 and no money moves twice.
 * Approving also retries a `failed` row (Stripe idempotency key = row id, so no double charge).
 */
export async function decide(payoutId: string, approve: boolean, by: string): Promise<DecideResult> {
  const col = await ledger();
  const now = deps.now().toISOString();
  const row = await col.findOneAndUpdate(
    { id: payoutId, status: { $in: ["needs_approval", "failed"] } },
    {
      $set: { status: approve ? "approved" : "rejected", decidedBy: by, updatedAt: now },
      $push: { history: event(approve ? "approved" : "rejected", approve ? "manager approved" : "manager declined", by) },
    },
    { returnDocument: "after" },
  );
  if (!row) {
    const current = await col.findOne({ id: payoutId });
    if (!current) return { ok: false, error: "payout not found", status: 404 };
    return { ok: false, error: `already ${current.status}`, status: 409, row: current };
  }

  if (row.transactionId) await mark(row.transactionId, "manager_decided");
  const c = await deps.collections();
  const [employee, tx] = await Promise.all([
    c.employees.findOne({ id: row.employeeId }),
    row.transactionId ? c.transactions.findOne({ id: row.transactionId }) : null,
  ]);
  const txLike = tx ?? { id: row.transactionId ?? row.id, merchant: "your expense", category: "", amount: row.amount };

  if (!approve) {
    if (tx) await c.transactions.updateOne({ id: tx.id }, { $set: { status: "rejected" } });
    if (employee) await sendSms(employee.phone, texts.declinedByManager(row.amount, txLike.merchant));
    return { ok: true, decision: "rejected", row };
  }

  const res = await execute(row.id);
  if (employee) {
    if (res.status === "paid") await markPaid(res.row, txLike, employee);
    else if (res.status === "failed") await sendSms(employee.phone, texts.payoutFailed(row.amount, txLike.merchant));
  }
  return { ok: true, decision: "approved", payout: res };
}
