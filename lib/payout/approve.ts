// Manager decisions on charges the auto-pay rules held back (over $100 or over the daily cap).
// A human said yes, so the auto-pay limits don't apply here; policy already ran in reimburse().
import { collections } from "@/lib/db";
import { formatUsd, sendPaidBack, sendSms } from "@/lib/notify/sms";
import { payoutIsMocked, payoutsCollection, sendStripe } from "./index";

export type ApprovalResult =
  | { ok: true; status: "paid" | "rejected"; amount: number; link?: string }
  | { ok: false; error: string };

async function load(transactionId: string) {
  const c = await collections();
  const tx = await c.transactions.findOne({ id: transactionId });
  const employee = tx ? await c.employees.findOne({ id: tx.employeeId }) : null;
  return { c, tx, employee };
}

export async function approvePayout(transactionId: string, approver = "manager"): Promise<ApprovalResult> {
  const { c, tx, employee } = await load(transactionId);
  if (!tx || !employee) return { ok: false, error: "transaction not found" };
  const col = await payoutsCollection();

  // Claim the held payout so a double click can't pay twice.
  const held = await col.findOneAndUpdate(
    { transactionId, status: "needs_approval" },
    { $set: { status: "pending", approvedBy: approver, decidedAt: new Date().toISOString() } },
    { returnDocument: "after" },
  );
  if (!held) return { ok: false, error: "nothing waiting for approval on this charge" };

  try {
    let stripeId: string;
    let link: string | undefined;
    if (payoutIsMocked) {
      stripeId = `mock_${held.id}`;
      console.log(`[payout:mock] approved ${tx.employeeId} <- $${held.amount.toFixed(2)} (${held.id})`);
    } else {
      ({ stripeId, link } = await sendStripe(held.id, tx.employeeId, held.amount, tx.id));
    }
    await col.updateOne({ id: held.id }, { $set: { status: "paid", stripeId, link } });
    await c.transactions.updateOne({ id: tx.id }, { $set: { status: "paid" } });
    await c.decisions.updateOne(
      { transactionId: tx.id },
      { $set: { paidAt: new Date().toISOString(), amountPaid: held.amount } },
    );
    await sendPaidBack(employee.phone, held.amount, link);
    return { ok: true, status: "paid", amount: held.amount, link };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // put it back so the manager can retry
    await col.updateOne({ id: held.id }, { $set: { status: "needs_approval", reason } });
    return { ok: false, error: reason };
  }
}

export async function rejectPayout(transactionId: string, approver = "manager"): Promise<ApprovalResult> {
  const { c, tx, employee } = await load(transactionId);
  if (!tx || !employee) return { ok: false, error: "transaction not found" };
  const col = await payoutsCollection();
  const held = await col.findOneAndUpdate(
    { transactionId, status: "needs_approval" },
    { $set: { status: "rejected", approvedBy: approver, decidedAt: new Date().toISOString() } },
  );
  if (!held) return { ok: false, error: "nothing waiting for approval on this charge" };
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: "rejected" } });
  await sendSms(employee.phone, `${formatUsd(held.amount)} at ${tx.merchant} wasn't approved by your manager.`);
  return { ok: true, status: "rejected", amount: held.amount };
}
