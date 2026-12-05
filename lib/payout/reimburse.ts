// Shared "this is a work expense, pay it back" flow, used by /api/charge (auto work)
// and /api/sms (employee replied Y).
import * as policy from "@/lib/policy/check";
import { collections } from "@/lib/db";
import type { Transaction } from "@/lib/types";
import { sendPaidBack, sendSms, formatUsd } from "@/lib/notify/sms";
import { payout, type PayoutResult } from "./index";

export type PolicyVerdict = { allowed: boolean; reason?: string };

export type ReimburseResult =
  | { outcome: "rejected"; reason?: string }
  | { outcome: "paid" | "needs_approval"; payout: PayoutResult };

// Agent D owns checkPolicy; accept whatever reasonable shape it returns
// (boolean, or an object with allowed/ok/approved/pass/compliant + reason).
export function toVerdict(r: unknown): PolicyVerdict {
  if (typeof r === "boolean") return { allowed: r };
  if (r && typeof r === "object") {
    const o = r as Record<string, unknown>;
    const flag = ["allowed", "ok", "approved", "pass", "passed", "compliant", "valid"].find(
      (k) => typeof o[k] === "boolean",
    );
    const reason = [o.reason, o.message, Array.isArray(o.reasons) ? o.reasons.join("; ") : undefined].find(
      (x): x is string => typeof x === "string" && x.length > 0,
    );
    if (flag) return { allowed: o[flag] as boolean, reason };
    if (Array.isArray(o.violations)) return { allowed: o.violations.length === 0, reason };
  }
  // Unknown shape: fail closed, a human can approve it.
  return { allowed: false, reason: "policy check returned an unexpected result" };
}

export async function runPolicy(tx: Transaction): Promise<PolicyVerdict> {
  const fn = (policy as unknown as { checkPolicy: (tx: Transaction) => unknown }).checkPolicy;
  return toVerdict(await fn(tx));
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

  const p = await payout(tx.employeeId, tx.amount, { transactionId: tx.id });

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
