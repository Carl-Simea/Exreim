// Receipts from the phone app: scan, correct, submit.
// Money rule, in code: only an UNEDITED server-side vision scan of a CARD charge may auto-pay.
// Cash, hand-typed and edited receipts always wait for a manager (nothing else proves them).
import { z } from "zod";
import { LineItem, type Excluded } from "@/lib/policy/types";
import type { Receipt } from "@/lib/policy/receipt";
import type { Employee, Transaction } from "@/lib/types";
import { deps } from "@/lib/payout/deps";
import { event, isDuplicateKey, ledger, newPayoutId, type LedgerRow } from "@/lib/payout/ledger";
import { requestApproval } from "@/lib/payout/outcomes";
import { policyTx, settle, type ReceiptRequest } from "@/lib/payout/reimburse";

export type ReceiptScan = {
  id: string;
  employeeId: string;
  source: "gemini" | "mock";
  receipt: Receipt;
  createdAt: string;
};

export const ExpenseInput = z.object({
  /** made by the app once per form, so a double tap cannot create two expenses */
  requestId: z.string().min(8).max(80),
  employeeId: z.string().min(1).max(64),
  /** set when this receipt belongs to a card charge that asked for one */
  transactionId: z.string().min(1).max(100).optional(),
  scanId: z.string().max(80).optional(),
  merchant: z.string().trim().min(1).max(200),
  category: z.enum(["restaurant", "rideshare", "office_supplies", "hotel", "other"]),
  items: z.array(LineItem.extend({ price: z.number().positive().max(10_000) })).min(1).max(100),
  tax: z.number().min(0).max(10_000).default(0),
  tip: z.number().min(0).max(10_000).default(0),
});
export type ExpenseInput = z.infer<typeof ExpenseInput>;

export type ExpenseResult =
  | { ok: true; status: "paid" | "needs_approval" | "rejected" | "failed" | "in_progress" | "duplicate"; total: number; approved: number; message: string; review: string[]; excluded?: Excluded[] }
  | { ok: false; error: string; code: number };

const cents = (n: number) => Math.round(n * 100);
const round2 = (n: number) => Math.round(n * 100) / 100;

const scans = async () => (await deps.db()).collection<ReceiptScan>("receipt_scans");
const requests = async () => (await deps.db()).collection<ReceiptRequest>("receipt_requests");

export async function scanReceipt(employeeId: string, image: Buffer, mimeType: string) {
  const parsed = await deps.parseReceipt(image, mimeType);
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const scan: ReceiptScan = {
    id: `scan_${crypto.randomUUID()}`,
    employeeId,
    source: parsed.source ?? "mock",
    receipt: parsed.receipt,
    createdAt: deps.now().toISOString(),
  };
  await (await scans()).insertOne({ ...scan });
  return { ok: true as const, scanId: scan.id, source: scan.source, receipt: scan.receipt, warnings: parsed.warnings ?? [] };
}

export async function waitingReceipts(employeeId: string) {
  const open = await (await requests()).find({ employeeId, status: "waiting" }).sort({ createdAt: -1 }).limit(10).toArray();
  const c = await deps.collections();
  const out: { transactionId: string; merchant: string; amount: number }[] = [];
  for (const r of open) {
    const tx = await c.transactions.findOne({ id: r.transactionId });
    if (tx) out.push({ transactionId: tx.id, merchant: tx.merchant, amount: tx.amount });
  }
  return out;
}

/** Same lines, same prices, same tax and tip: everything the money depends on. */
function sameAsScan(input: ExpenseInput, scan: Receipt) {
  const key = (items: { name: string; price: number }[]) => items.map((i) => `${i.name.trim()}|${cents(i.price)}`).sort().join("\n");
  return key(input.items) === key(scan.items) && cents(input.tax) === cents(scan.tax ?? 0) && cents(input.tip) === cents(scan.tip ?? 0);
}

export async function submitExpense(raw: ExpenseInput): Promise<ExpenseResult> {
  const input = ExpenseInput.parse(raw);
  const c = await deps.collections();
  const employee = await c.employees.findOne({ id: input.employeeId });
  if (!employee) return { ok: false, error: "unknown employee", code: 404 };

  const total = round2(input.items.reduce((s, i) => s + i.price, 0) + input.tax + input.tip);
  const scan = input.scanId ? await (await scans()).findOne({ id: input.scanId, employeeId: employee.id }) : null;

  const review: string[] = [];
  if (!input.transactionId) review.push("paid in cash");
  if (!scan) review.push("entered by hand or read on the phone");
  else if (scan.source !== "gemini") review.push("scan not verified by the server");
  if (scan && !sameAsScan(input, scan.receipt)) review.push("edited by employee");

  return input.transactionId
    ? attachToCharge(input, employee, total, review)
    : cashExpense(input, employee, total, review);
}

async function cashExpense(input: ExpenseInput, employee: Employee, total: number, review: string[]): Promise<ExpenseResult> {
  const c = await deps.collections();
  const id = `tx_cash_${input.requestId}`;
  const earlier = await c.transactions.findOne({ id });
  if (earlier && (await (await ledger()).findOne({ idempotencyKey: `tx:${id}` }))) {
    return { ok: true, status: "duplicate", total, approved: 0, message: "Already submitted.", review };
  }
  const now = deps.now().toISOString();
  const tx: Transaction = {
    id,
    employeeId: employee.id,
    merchant: input.merchant,
    category: input.category,
    amount: total,
    timestamp: now,
    lat: employee.office.lat,
    lng: employee.office.lng,
    status: "new",
  };
  if (earlier) {
    // a first attempt died between the charge and the ledger row: finish it with what was just sent
    await c.transactions.updateOne({ id }, { $set: { merchant: tx.merchant, category: tx.category, amount: tx.amount } });
    return hold(input, tx, employee, review);
  }
  await c.transactions.insertOne({ ...tx });
  await c.decisions.insertOne({
    transactionId: id,
    employeeId: employee.id,
    tier: "work",
    score: 0.5,
    reason: "Paid in cash. Receipt lines checked against policy.",
    signals: review,
    createdAt: now,
  });
  return hold(input, tx, employee, review);
}

async function attachToCharge(input: ExpenseInput, employee: Employee, total: number, review: string[]): Promise<ExpenseResult> {
  const c = await deps.collections();
  const tx = await c.transactions.findOne({ id: input.transactionId!, employeeId: employee.id });
  if (!tx) return { ok: false, error: "charge not found", code: 404 };
  if (Math.abs(total - tx.amount) > Math.max(2, tx.amount * 0.3)) {
    return { ok: false, error: `Receipt adds up to $${total.toFixed(2)}, the card charge is $${tx.amount.toFixed(2)}.`, code: 422 };
  }
  const col = await requests();
  const claimed = await col.findOneAndUpdate(
    { transactionId: tx.id, status: "waiting" },
    { $set: { status: "processing", updatedAt: deps.now().toISOString() } },
    { returnDocument: "after" },
  );
  if (!claimed) return { ok: false, error: "this charge is not waiting for a receipt", code: 409 };
  const finish = (status: ReceiptRequest["status"]) =>
    col.updateOne({ transactionId: tx.id }, { $set: { status, updatedAt: deps.now().toISOString() } });

  try {
    let result: ExpenseResult;
    if (review.length) {
      result = await hold(input, tx, employee, review);
    } else {
      const out = await settle(tx, employee, input.items, true);
      const policy = "policy" in out ? out.policy : null;
      const status = out.outcome === "paid" || out.outcome === "needs_approval" || out.outcome === "rejected" || out.outcome === "failed" ? out.outcome : "in_progress";
      result = { ok: true, status, total, approved: policy?.approvedAmount ?? 0, message: policy?.message ?? "Already submitted.", review };
    }
    await finish("done");
    return result;
  } catch (e) {
    await finish("waiting");
    throw e;
  }
}

/** Policy still computes the amount; a manager releases it. */
async function hold(input: ExpenseInput, tx: Transaction, employee: Employee, review: string[]): Promise<ExpenseResult> {
  const c = await deps.collections();
  const checked = await deps.checkPolicy(policyTx(tx), input.items);
  // a receipt is attached, so "needs a receipt" is no longer a reason of its own
  const flags = (checked.flags ?? []).filter((f) => !/receipt/i.test(f));
  const approved = round2(Math.max(0, Math.min(checked.approvedAmount, tx.amount)));
  const covered = approved > 0;
  const now = deps.now().toISOString();
  const row: LedgerRow = {
    id: newPayoutId(),
    idempotencyKey: `tx:${tx.id}`,
    employeeId: employee.id,
    transactionId: tx.id,
    amount: approved,
    reason: `Needs review: ${[...review, ...flags].join(", ")}`,
    policy: {
      requestedAmount: tx.amount,
      approvedAmount: approved,
      excluded: checked.excluded,
      category: checked.category,
      message: checked.message,
      receipt: true,
      status: checked.status,
      flags,
    },
    status: covered ? "needs_approval" : "rejected",
    createdAt: now,
    updatedAt: now,
    history: [event(covered ? "needs_approval" : "rejected", covered ? review.join(", ") : `policy approved $0: ${checked.message}`)],
  };
  try {
    await (await ledger()).insertOne({ ...row });
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    return { ok: true, status: "duplicate", total: tx.amount, approved: 0, message: "Already submitted.", review };
  }
  if (covered) await requestApproval(row, tx, employee);
  else await c.transactions.updateOne({ id: tx.id }, { $set: { status: "rejected" } });
  return { ok: true, status: covered ? "needs_approval" : "rejected", total: tx.amount, approved, message: checked.message, review, excluded: checked.excluded };
}
