// Money back in: when a paid reimbursement was for a client, raise a rebill invoice in Monk.
// "paid Maya $86.00 -> invoice Northwind $86.00"
import { z } from "zod";
import type { Employee, Transaction } from "@/lib/types";
import { createRebillInvoice, rebillNumber, type MonkInvoice, type MonkInvoiceResult } from "@/lib/sponsors/monk";
import { BillableTag, MIN_REBILL_CONFIDENCE, resolveBillable } from "./billable";
import { deps } from "./deps";
import { event, isDuplicateKey, ledger, type LedgerRow } from "./ledger";

export type Rebill = {
  id: string;
  payoutId: string; // unique: one invoice per payout, ever
  transactionId?: string;
  employeeId: string;
  employeeName: string;
  merchant: string;
  category: string;
  client: { id: string; name: string };
  project?: { id: string; name: string };
  amount: number;
  invoiceNumber: string;
  tag: BillableTag;
  monk: MonkInvoiceResult;
  createdAt: string;
};

type Emp = Pick<Employee, "id" | "name">;
type Tx = Pick<Transaction, "id" | "merchant" | "category" | "amount" | "timestamp">;

let indexed: Promise<unknown> | null = null;
async function rebills() {
  const col = (await deps.db()).collection<Rebill>("rebills");
  indexed ??= col.createIndex({ payoutId: 1 }, { unique: true }).catch(() => (indexed = null));
  await indexed;
  return col;
}
/** tests: forget cached index creation when the db is swapped */
export function resetRebillCache() {
  indexed = null;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function buildInvoice(row: LedgerRow, tx: Tx, employee: Emp, tag: BillableTag, issued: Date): MonkInvoice {
  const due = new Date(issued.getTime() + 30 * 24 * 60 * 60 * 1000);
  const amount = row.amount; // exactly what we paid out; excluded items (alcohol...) are never rebilled
  return {
    externalId: `rebill:${row.id}`,
    type: "client_rebill",
    direction: "receivable",
    number: rebillNumber(row.id, issued),
    customer: { id: tag.clientId, name: tag.clientName },
    ...(tag.projectId && tag.projectName ? { project: { id: tag.projectId, name: tag.projectName } } : {}),
    currency: "USD",
    amount,
    issueDate: ymd(issued),
    dueDate: ymd(due),
    terms: "net_30",
    lines: [
      {
        description: `${tx.merchant} (${row.policy?.category ?? tx.category}), ${employee.name}`.slice(0, 300),
        quantity: 1,
        unitAmount: amount,
        amount,
        expenseDate: tx.timestamp,
        incurredBy: employee.name,
        receiptAttached: !!row.policy?.receipt,
      },
    ],
    memo: `Rebill of ${tag.projectName ? `${tag.projectName} ` : ""}expense. Tagged by ${tag.source}: ${tag.evidence}`.slice(0, 500),
    source: { payoutId: row.id, transactionId: row.transactionId, tagSource: tag.source, tagEvidence: tag.evidence },
  };
}

export type RebillOutcome =
  | { rebilled: true; rebill: Rebill }
  | { rebilled: false; why: "not_paid" | "not_billable" | "low_confidence" | "already_rebilled"; tag?: BillableTag };

/**
 * Raise the rebill for a paid ledger row. Safe to call any number of times: the `rebills`
 * unique index + Monk idempotency key mean one invoice per payout.
 * Pass `tag` to force a client (manual/late Cognee tag); otherwise it's resolved.
 */
export async function rebillPayout(row: LedgerRow, tx: Tx, employee: Emp, tag?: BillableTag): Promise<RebillOutcome> {
  if (row.status !== "paid" || row.amount <= 0) return { rebilled: false, why: "not_paid" };
  const col = await rebills();
  if (await col.findOne({ payoutId: row.id })) return { rebilled: false, why: "already_rebilled" };

  const resolved = tag ?? (await resolveBillable({ id: tx.id, employeeId: employee.id, timestamp: tx.timestamp }));
  if (!resolved) return { rebilled: false, why: "not_billable" };
  if (resolved.confidence < MIN_REBILL_CONFIDENCE) return { rebilled: false, why: "low_confidence", tag: resolved };

  const issued = deps.now();
  const invoice = buildInvoice(row, tx, employee, resolved, issued);
  const rebill: Rebill = {
    id: `rb_${row.id.replace(/^po_/, "")}`,
    payoutId: row.id,
    transactionId: row.transactionId,
    employeeId: employee.id,
    employeeName: employee.name,
    merchant: tx.merchant,
    category: row.policy?.category ?? tx.category,
    client: invoice.customer,
    project: invoice.project,
    amount: invoice.amount,
    invoiceNumber: invoice.number,
    tag: resolved,
    monk: { status: "failed", number: invoice.number, error: "not sent yet", at: issued.toISOString() },
    createdAt: issued.toISOString(),
  };
  // claim first, then call Monk, so two racing callers can't both invoice
  try {
    await col.insertOne({ ...rebill });
  } catch (e) {
    if (isDuplicateKey(e)) return { rebilled: false, why: "already_rebilled" };
    throw e;
  }

  rebill.monk = await createRebillInvoice(invoice);
  await col.updateOne({ payoutId: row.id }, { $set: { monk: rebill.monk } });
  await (await ledger()).updateOne(
    { id: row.id },
    {
      $set: { rebill: { invoiceNumber: invoice.number, clientName: resolved.clientName, amount: invoice.amount, status: rebill.monk.status } },
      $push: {
        history: event(
          "paid",
          rebill.monk.status === "failed"
            ? `rebill to ${resolved.clientName} failed: ${rebill.monk.error}`
            : `rebilled ${resolved.clientName} on invoice ${invoice.number} (${resolved.source}: ${resolved.evidence})`,
        ),
      },
    },
  );
  return { rebilled: true, rebill };
}

/** Retry a rebill whose Monk call failed (same invoice number + idempotency key). */
export async function retryRebill(payoutId: string): Promise<Rebill | null> {
  const col = await rebills();
  const rb = await col.findOne({ payoutId, "monk.status": "failed" });
  if (!rb) return null;
  const row = await (await ledger()).findOne({ id: payoutId });
  const c = await deps.collections();
  const tx = rb.transactionId ? await c.transactions.findOne({ id: rb.transactionId }) : null;
  if (!row || !tx) return null;
  const invoice = buildInvoice(row, tx, { id: rb.employeeId, name: rb.employeeName }, rb.tag, new Date(rb.createdAt));
  const monk = await createRebillInvoice(invoice);
  await col.updateOne({ payoutId }, { $set: { monk } });
  return { ...rb, monk };
}

/** Tag a charge after the fact (dashboard / late Cognee tag) and rebill it if it's already paid. */
export const ManualTag = BillableTag.omit({ source: true, confidence: true, evidence: true }).extend({
  evidence: z.string().max(200).optional(),
});

export async function tagAndRebill(
  transactionId: string,
  tag: z.infer<typeof ManualTag>,
  by: string,
): Promise<RebillOutcome | { rebilled: false; why: "not_found" }> {
  const c = await deps.collections();
  const tx = await c.transactions.findOne({ id: transactionId });
  if (!tx) return { rebilled: false, why: "not_found" };
  const full: BillableTag = { ...tag, source: "manual", confidence: 1, evidence: tag.evidence || `tagged by ${by}` };
  await c.decisions.updateOne({ transactionId }, { $set: { billable: full } });
  const [row, employee] = await Promise.all([
    (await ledger()).findOne({ transactionId, status: "paid" }),
    c.employees.findOne({ id: tx.employeeId }),
  ]);
  // not paid yet: the tag is stored and the rebill fires when it gets paid
  if (!row || !employee) return { rebilled: false, why: "not_paid", tag: full };
  return rebillPayout(row, tx, employee, full);
}

// ---------------------------------------------------------------- dashboard summary

export type MoneyFlow = {
  out: number; // reimbursed to employees
  backIn: number; // invoiced to clients
  net: number; // what the company actually absorbs
  recoveryRate: number; // backIn / out, 0..1
  byClient: { clientId: string; clientName: string; invoiced: number; count: number }[];
  recent: {
    payoutId: string;
    paidAt: string;
    employeeName: string;
    merchant: string;
    paid: number;
    rebill: { client: string; project?: string; amount: number; invoiceNumber: string; monkStatus: MonkInvoiceResult["status"]; tagSource: BillableTag["source"]; evidence: string } | null;
  }[];
  monkMode: "live" | "mock";
};

export async function moneyFlow(opts: { sinceDays?: number; limit?: number } = {}): Promise<MoneyFlow> {
  const since = new Date(deps.now().getTime() - (opts.sinceDays ?? 30) * 24 * 60 * 60 * 1000).toISOString();
  const [paid, rbs, c] = await Promise.all([
    (await ledger()).find({ status: "paid", paidAt: { $gte: since } }).sort({ paidAt: -1 }).toArray(),
    (await rebills()).find({ createdAt: { $gte: since } }).toArray(),
    deps.collections(),
  ]);
  const live = rbs.filter((r) => r.monk.status !== "failed");
  const rbByPayout = new Map(rbs.map((r) => [r.payoutId, r]));
  const out = round2(paid.reduce((s, r) => s + r.amount, 0));
  const backIn = round2(live.reduce((s, r) => s + r.amount, 0));

  const byClient = new Map<string, { clientId: string; clientName: string; invoiced: number; count: number }>();
  for (const r of live) {
    const cur = byClient.get(r.client.id) ?? { clientId: r.client.id, clientName: r.client.name, invoiced: 0, count: 0 };
    cur.invoiced = round2(cur.invoiced + r.amount);
    cur.count++;
    byClient.set(r.client.id, cur);
  }

  const recentRows = paid.slice(0, opts.limit ?? 12);
  const emps = await c.employees.find({ id: { $in: [...new Set(recentRows.map((r) => r.employeeId))] } }).toArray();
  const txs = await c.transactions
    .find({ id: { $in: recentRows.map((r) => r.transactionId).filter((x): x is string => !!x) } })
    .toArray();
  const empName = new Map(emps.map((e) => [e.id, e.name]));
  const txById = new Map(txs.map((t) => [t.id, t]));

  return {
    out,
    backIn,
    net: round2(out - backIn),
    recoveryRate: out > 0 ? Math.min(1, backIn / out) : 0,
    byClient: [...byClient.values()].sort((a, b) => b.invoiced - a.invoiced),
    recent: recentRows.map((r) => {
      const rb = rbByPayout.get(r.id);
      return {
        payoutId: r.id,
        paidAt: r.paidAt ?? r.updatedAt,
        employeeName: empName.get(r.employeeId) ?? r.employeeId,
        merchant: (r.transactionId && txById.get(r.transactionId)?.merchant) || r.reason,
        paid: r.amount,
        rebill: rb
          ? {
              client: rb.client.name,
              project: rb.project?.name,
              amount: rb.amount,
              invoiceNumber: rb.invoiceNumber,
              monkStatus: rb.monk.status,
              tagSource: rb.tag.source,
              evidence: rb.tag.evidence,
            }
          : null,
      };
    }),
    monkMode: process.env.MONK_AR_INVOICE_URL && process.env.MONK_API_KEY ? "live" : "mock",
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
