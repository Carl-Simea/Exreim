// What happens after the ledger decides: update the transaction + decision and text people.
import type { Employee, Transaction } from "@/lib/types";
import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { deps } from "./deps";
import { exportToMonk, type MonkRecord } from "@/lib/sponsors/monk";
import { event, ledger, type LedgerRow } from "./ledger";
import { rebillPayout } from "./rebill";
import { mark } from "./timing";
import { recordChargeEvent } from "@/lib/sponsors/mongodb-live";
import type { PayoutResult } from "./index";

type Emp = Pick<Employee, "id" | "name" | "phone"> & { managerPhone?: string };
type Tx = Pick<Transaction, "id" | "merchant" | "category" | "amount">;

export function managerPhoneFor(employee: Emp): string | null {
  return employee.managerPhone || process.env.MANAGER_PHONE || null;
}

/** "Paid back $54.00 for X" or "Paid back $42.00 of $54.00, 2 beers excluded" */
export function paidText(row: LedgerRow, tx: Tx): string {
  const p = row.policy;
  if (p && row.amount < p.requestedAmount && p.excluded.length) {
    return texts.paidPartial(row.amount, p.requestedAmount, p.excluded, row.link);
  }
  return texts.paidFull(row.amount, tx.merchant, row.link);
}

export function monkRecordFor(row: LedgerRow, tx: Tx, employee: Emp): MonkRecord {
  const requested = row.policy?.requestedAmount ?? row.amount;
  const excludedAmount = Math.round((requested - row.amount) * 100) / 100;
  return {
    externalId: row.id,
    type: "expense_reimbursement",
    direction: "payable",
    status: "paid",
    counterparty: { id: employee.id, name: employee.name, phone: employee.phone },
    amount: row.amount,
    requestedAmount: requested,
    currency: "USD",
    category: row.policy?.category ?? tx.category ?? "uncategorized",
    merchant: tx.merchant,
    memo: row.reason.slice(0, 500),
    lines: [
      { description: `${tx.merchant} (${row.policy?.category ?? tx.category})`, amount: row.amount, reimbursable: true },
      ...(excludedAmount > 0
        ? [{
            description: (row.policy?.excluded ?? []).map((e) => `${e.item}: ${e.reason}`).join("; ") || "excluded by policy",
            amount: excludedAmount,
            reimbursable: false,
          }]
        : []),
    ],
    payment: { rail: row.rail ?? "mock", reference: row.stripeId ?? row.txHash, paidAt: row.paidAt ?? deps.now().toISOString() },
    transactionId: row.transactionId,
    approvedBy: row.decidedBy,
    source: "instant-reimbursement-agent",
  };
}

export async function markPaid(row: LedgerRow, tx: Tx, employee: Emp) {
  const c = await deps.collections();
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: "paid" } });
  await c.decisions.updateOne(
    { transactionId: tx.id },
    { $set: { paidAt: row.paidAt ?? deps.now().toISOString(), amountPaid: row.amount } },
  );
  await sendSms(employee.phone, paidText(row, tx));
  await mark(tx.id, "paid_text_sent");
  void recordChargeEvent({ kind: "paid", employeeId: employee.id, category: tx.category }, row.amount);

  // finance-ops sync after the employee has their money; failure is recorded, never thrown
  const monk = await exportToMonk(monkRecordFor(row, tx, employee));
  await (await ledger()).updateOne(
    { id: row.id },
    {
      $set: { monk },
      $push: {
        history: event(
          "paid",
          monk.status === "failed" ? `Monk export failed: ${monk.error}` : `synced to Monk as ${monk.recordId}${monk.status === "mocked" ? " (mock)" : ""}`,
        ),
      },
    },
  );

  // money back in: billable to a client? raise the rebill invoice (Monk AR). Never blocks the payout.
  try {
    const full = await c.transactions.findOne({ id: tx.id });
    const fresh = await (await ledger()).findOne({ id: row.id });
    if (full && fresh) await rebillPayout(fresh, full, employee);
  } catch (e) {
    console.error(`[rebill] ${row.id} failed`, e);
  }
}

/** Park it for a manager: text them "Maya requests $312.00 hotel, approve? Y/N" and tell the employee. */
export async function requestApproval(row: LedgerRow, tx: Tx, employee: Emp) {
  const c = await deps.collections();
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: "needs_approval" } });
  const managerPhone = managerPhoneFor(employee);
  if (managerPhone) {
    await (await ledger()).updateOne(
      { id: row.id },
      { $set: { managerPhone }, $push: { history: event("needs_approval", `texted manager at ${managerPhone}`) } },
    );
    await sendSms(managerPhone, texts.managerRequest(employee.name, row.amount, tx.category || tx.merchant));
    await mark(tx.id, "manager_requested");
  } else {
    console.warn(`[approve] no manager phone for ${employee.id}; ${row.id} waits on the dashboard`);
  }
  await sendSms(employee.phone, texts.needsManager(row.amount, tx.merchant));
}

/** Route any payout result to the right side effects + text. */
export async function handlePayoutResult(res: PayoutResult, tx: Tx, employee: Emp) {
  if (res.duplicate) return; // first call already did all of this
  switch (res.status) {
    case "paid":
      return markPaid(res.row, tx, employee);
    case "needs_approval":
      return requestApproval(res.row, tx, employee);
    case "failed":
      return void (await sendSms(employee.phone, texts.payoutFailed(res.amount, tx.merchant)));
  }
}
