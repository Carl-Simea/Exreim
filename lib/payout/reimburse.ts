// Shared "this is a work expense, pay it back" flow, used by /api/charge (auto work)
// and /api/sms (employee replied Y).
import { checkPolicy, matchCategory } from "@/lib/policy/check";
import { getActiveRules } from "@/lib/policy/store";
import { collections } from "@/lib/db";
import type { Transaction } from "@/lib/types";
import { sendPaidBack, sendSms, formatUsd } from "@/lib/notify/sms";
import { payout, type PayoutResult } from "./index";

export type PolicyVerdict = { allowed: boolean; approvedAmount: number; reason?: string };

export type ReimburseResult =
  | { outcome: "rejected"; reason?: string }
  | { outcome: "paid" | "needs_approval"; payout: PayoutResult };

/**
 * Run the active policy against a charge. Card charges carry no line items, so this applies
 * category caps (per_day caps count what this employee already got today in that category).
 * Anything with $0 left after policy is rejected; otherwise we pay the approved amount.
 */
export async function runPolicy(tx: Transaction): Promise<PolicyVerdict> {
  const rules = await getActiveRules();
  const cat = matchCategory(tx, rules);
  let spentTodayInCategory = 0;
  if (cat?.limitType === "per_day") {
    const { transactions, decisions } = await collections();
    const dayStart = new Date(tx.timestamp);
    dayStart.setUTCHours(0, 0, 0, 0);
    const sameDay = await transactions
      .find({ employeeId: tx.employeeId, id: { $ne: tx.id }, status: "paid", timestamp: { $gte: dayStart.toISOString(), $lte: tx.timestamp } })
      .toArray();
    const inCat = sameDay.filter((t) => matchCategory(t, rules)?.name === cat.name);
    const paid = await decisions.find({ transactionId: { $in: inCat.map((t) => t.id) } }).toArray();
    spentTodayInCategory = paid.reduce((s, d) => s + (d.amountPaid ?? 0), 0);
  }
  const r = checkPolicy({ ...tx, spentTodayInCategory }, [], rules);
  return {
    allowed: r.approvedAmount > 0,
    approvedAmount: r.approvedAmount,
    reason: r.excluded.length ? r.message : undefined,
  };
}

/** Policy check -> payout -> update tx/decision -> text the employee. */
export async function reimburse(tx: Transaction, phone: string): Promise<ReimburseResult> {
  const { transactions, decisions } = await collections();

  const verdict = await runPolicy(tx);
  if (!verdict.allowed) {
    await transactions.updateOne({ id: tx.id }, { $set: { status: "rejected" } });
    await sendSms(
      phone,
      `${formatUsd(tx.amount)} at ${tx.merchant} isn't covered by policy${verdict.reason ? `: ${verdict.reason}` : ""}.`,
    );
    return { outcome: "rejected", reason: verdict.reason };
  }

  const p = await payout(tx.employeeId, verdict.approvedAmount, { transactionId: tx.id });

  if (p.status === "paid") {
    await transactions.updateOne({ id: tx.id }, { $set: { status: "paid" } });
    await decisions.updateOne(
      { transactionId: tx.id },
      { $set: { paidAt: new Date().toISOString(), amountPaid: p.amount } },
    );
    await sendPaidBack(phone, p.amount, p.link);
  } else {
    await transactions.updateOne({ id: tx.id }, { $set: { status: "needs_approval" } });
    await sendSms(phone, `${formatUsd(p.amount)} at ${tx.merchant} needs manager approval. We'll text you once it's paid.`);
  }
  return { outcome: p.status, payout: p };
}
