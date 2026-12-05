// Transaction-keyed approve/reject for the dashboard (agent A's entry point).
// Delegates to approvals.decide(), which owns the atomic claim, ledger history and texts.
import { decide } from "./approvals";
import { ledger } from "./ledger";

export type ApprovalResult =
  | { ok: true; status: "paid" | "rejected" | "failed" | "in_progress"; amount: number; link?: string }
  | { ok: false; error: string };

async function heldPayoutId(transactionId: string): Promise<string | null> {
  const row = await (await ledger()).findOne({ transactionId, status: { $in: ["needs_approval", "failed"] } });
  return row?.id ?? null;
}

export async function approvePayout(transactionId: string, approver = "manager"): Promise<ApprovalResult> {
  const id = await heldPayoutId(transactionId);
  if (!id) return { ok: false, error: "nothing waiting for approval on this charge" };
  const r = await decide(id, true, `dashboard:${approver}`);
  if (!r.ok) return { ok: false, error: r.error };
  if (r.decision !== "approved") return { ok: false, error: "unexpected decision" };
  const p = r.payout;
  return { ok: true, status: p.status === "needs_approval" ? "in_progress" : p.status === "rejected" ? "rejected" : p.status, amount: p.amount, link: p.link };
}

export async function rejectPayout(transactionId: string, approver = "manager"): Promise<ApprovalResult> {
  const id = await heldPayoutId(transactionId);
  if (!id) return { ok: false, error: "nothing waiting for approval on this charge" };
  const r = await decide(id, false, `dashboard:${approver}`);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, status: "rejected", amount: r.decision === "rejected" ? r.row.amount : 0 };
}
