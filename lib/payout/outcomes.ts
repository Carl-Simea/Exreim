// What happens after the ledger decides: update the transaction + decision and text people.
import type { Employee, Transaction } from "@/lib/types";
import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { deps } from "./deps";
import { ledger, type LedgerRow } from "./ledger";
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

export async function markPaid(row: LedgerRow, tx: Tx, employee: Emp) {
  const c = await deps.collections();
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: "paid" } });
  await c.decisions.updateOne(
    { transactionId: tx.id },
    { $set: { paidAt: row.paidAt ?? deps.now().toISOString(), amountPaid: row.amount } },
  );
  await sendSms(employee.phone, paidText(row, tx));
}

/** Park it for a manager: text them "Maya requests $312.00 hotel, approve? Y/N" and tell the employee. */
export async function requestApproval(row: LedgerRow, tx: Tx, employee: Emp) {
  const c = await deps.collections();
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: "needs_approval" } });
  const managerPhone = managerPhoneFor(employee);
  if (managerPhone) {
    await (await ledger()).updateOne({ id: row.id }, { $set: { managerPhone } });
    await sendSms(managerPhone, texts.managerRequest(employee.name, row.amount, tx.category || tx.merchant));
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
