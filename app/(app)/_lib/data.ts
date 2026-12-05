// Read-only queries for the app pages. No writes, no business rules: everything here only reads
// what the scoring / payout / policy code already stored.
import { collections, getDb } from "@/lib/db";
import type { Decision, Transaction, TransactionStatus } from "@/lib/types";
import type { LedgerRow } from "@/lib/payout/ledger";

export type Range = "mtd" | "7d" | "30d" | "90d";
export const parseRange = (v: unknown): Range => (v === "mtd" || v === "7d" || v === "90d" ? v : "30d");

const DAY = 86_400_000;

export function rangeStart(r: Range, now = new Date()): Date {
  if (r === "mtd") return new Date(now.getFullYear(), now.getMonth(), 1);
  const days = r === "7d" ? 7 : r === "90d" ? 90 : 30;
  return new Date(now.getTime() - days * DAY);
}

export type Row = {
  id: string;
  date: string;
  employeeId: string;
  employee: string;
  merchant: string;
  category: string;
  amount: number;
  status: TransactionStatus;
  tier: Decision["tier"] | null;
  score: number | null;
  reason: string | null;
  paidAt: string | null;
  amountPaid: number | null;
  private: boolean;
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function names() {
  const c = await collections();
  const emps = await c.employees.find({}, { projection: { _id: 0, id: 1, name: 1 } }).toArray();
  return new Map(emps.map((e) => [e.id, e.name]));
}

async function join(txs: Transaction[], nameMap?: Map<string, string>): Promise<Row[]> {
  const c = await collections();
  const n = nameMap ?? (await names());
  const decs = await c.decisions.find({ transactionId: { $in: txs.map((t) => t.id) } }, { projection: { _id: 0, sealed: 0 } }).toArray();
  const by = new Map(decs.map((d) => [d.transactionId, d]));
  return txs.map((t) => {
    const d = by.get(t.id);
    return {
      id: t.id,
      date: t.timestamp,
      employeeId: t.employeeId,
      employee: n.get(t.employeeId) ?? t.employeeId,
      merchant: t.merchant,
      category: t.category,
      amount: t.amount,
      status: t.status,
      tier: d?.tier ?? null,
      score: d?.score ?? null,
      reason: d?.reason ?? null,
      paidAt: d?.paidAt ?? null,
      amountPaid: d?.amountPaid ?? null,
      private: Boolean(d?.private),
    };
  });
}

export type Overview = {
  reimbursedMonth: number;
  reimbursedMonthCount: number;
  pendingApproval: number;
  pendingApprovalAmount: number;
  autoHandledPct: number | null;
  avgSecondsToReimburse: number | null;
  series: { day: string; amount: number }[];
  recent: Row[];
};

export async function getOverview(range: Range): Promise<Overview> {
  const c = await collections();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const since = rangeStart(range, now).toISOString();

  const [monthPaid, pending, rangeDecs, recentTx] = await Promise.all([
    c.decisions.find({ paidAt: { $gte: monthStart } }, { projection: { _id: 0, amountPaid: 1 } }).toArray(),
    c.transactions.find({ status: "needs_approval" }, { projection: { _id: 0, amount: 1 } }).toArray(),
    c.decisions
      .find({ createdAt: { $gte: since } }, { projection: { _id: 0, transactionId: 1, tier: 1, paidAt: 1, amountPaid: 1, createdAt: 1 } })
      .toArray(),
    c.transactions.find({}, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(8).toArray(),
  ]);

  const handled = rangeDecs.filter((d) => d.tier !== "unsure").length;
  const paid = rangeDecs.filter((d) => d.paidAt);
  const txTimes = await c.transactions
    .find({ id: { $in: paid.map((d) => d.transactionId) } }, { projection: { _id: 0, id: 1, timestamp: 1 } })
    .toArray();
  const ts = new Map(txTimes.map((t) => [t.id, new Date(t.timestamp).getTime()]));
  const waits = paid
    .map((d) => (new Date(d.paidAt!).getTime() - (ts.get(d.transactionId) ?? NaN)) / 1000)
    .filter((s) => Number.isFinite(s) && s >= 0);

  // daily reimbursed amount across the range
  const days = Math.max(1, Math.ceil((now.getTime() - new Date(since).getTime()) / DAY));
  const buckets = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) buckets.set(new Date(now.getTime() - i * DAY).toISOString().slice(0, 10), 0);
  for (const d of paid) {
    const k = d.paidAt!.slice(0, 10);
    if (buckets.has(k)) buckets.set(k, buckets.get(k)! + (d.amountPaid ?? 0));
  }

  return {
    reimbursedMonth: monthPaid.reduce((s, d) => s + (d.amountPaid ?? 0), 0),
    reimbursedMonthCount: monthPaid.length,
    pendingApproval: pending.length,
    pendingApprovalAmount: pending.reduce((s, t) => s + t.amount, 0),
    autoHandledPct: rangeDecs.length ? (handled / rangeDecs.length) * 100 : null,
    avgSecondsToReimburse: waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : null,
    series: [...buckets].map(([day, amount]) => ({ day, amount: Math.round(amount * 100) / 100 })),
    recent: await join(recentTx),
  };
}

export const STATUS_FILTERS = ["all", "paid", "unsure", "needs_approval", "personal", "rejected"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export async function getTransactions(opts: { range: Range; q?: string; status?: StatusFilter; employee?: string; page: number; pageSize: number }) {
  const c = await collections();
  const nameMap = await names();
  const filter: Record<string, unknown> = { timestamp: { $gte: rangeStart(opts.range).toISOString() } };
  if (opts.status && opts.status !== "all") filter.status = opts.status;
  if (opts.employee) filter.employeeId = opts.employee;
  if (opts.q) {
    const re = new RegExp(esc(opts.q), "i");
    const empIds = [...nameMap].filter(([, n]) => re.test(n)).map(([id]) => id);
    filter.$or = [{ merchant: re }, { category: re }, { employeeId: { $in: empIds } }];
  }
  const [total, txs] = await Promise.all([
    c.transactions.countDocuments(filter),
    c.transactions
      .find(filter, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .skip((opts.page - 1) * opts.pageSize)
      .limit(opts.pageSize)
      .toArray(),
  ]);
  return { total, rows: await join(txs, nameMap) };
}

export async function getApprovalQueue(): Promise<(Row & { holdReason: string | null })[]> {
  const c = await collections();
  const txs = await c.transactions.find({ status: "needs_approval" }, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(100).toArray();
  const rows = await join(txs);
  const ledger = await c.payouts
    .find({ transactionId: { $in: txs.map((t) => t.id) } }, { projection: { _id: 0, transactionId: 1, reason: 1, policy: 1 } })
    .toArray();
  const by = new Map(ledger.map((l) => [l.transactionId, l]));
  return rows.map((r) => {
    const l = by.get(r.id);
    return { ...r, holdReason: l?.policy?.flags?.join(", ") || l?.policy?.message || l?.reason || null };
  });
}

export type ReimbursementRow = Row & { rail: string | null; reference: string | null };

export async function getReimbursements(opts: { range: Range; q?: string; page: number; pageSize: number }) {
  const c = await collections();
  const nameMap = await names();
  const decFilter = { paidAt: { $gte: rangeStart(opts.range).toISOString() } };
  const decs = await c.decisions.find(decFilter, { projection: { _id: 0, transactionId: 1, paidAt: 1 } }).sort({ paidAt: -1 }).toArray();
  let ids = decs.map((d) => d.transactionId);
  if (opts.q) {
    const re = new RegExp(esc(opts.q), "i");
    const empIds = [...nameMap].filter(([, n]) => re.test(n)).map(([id]) => id);
    const match = await c.transactions
      .find({ id: { $in: ids }, $or: [{ merchant: re }, { employeeId: { $in: empIds } }] }, { projection: { _id: 0, id: 1 } })
      .toArray();
    const keep = new Set(match.map((m) => m.id));
    ids = ids.filter((i) => keep.has(i));
  }
  const pageIds = ids.slice((opts.page - 1) * opts.pageSize, opts.page * opts.pageSize);
  const txs = await c.transactions.find({ id: { $in: pageIds } }, { projection: { _id: 0 } }).toArray();
  const order = new Map(pageIds.map((id, i) => [id, i]));
  txs.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const rows = await join(txs, nameMap);
  const ledger = await c.payouts.find({ transactionId: { $in: pageIds } }, { projection: { _id: 0 } }).toArray();
  const by = new Map(ledger.map((l) => [l.transactionId, l]));
  const allPaid = await c.decisions.find(decFilter, { projection: { _id: 0, amountPaid: 1 } }).toArray();
  return {
    total: ids.length,
    sum: allPaid.reduce((s, d) => s + (d.amountPaid ?? 0), 0),
    rows: rows.map<ReimbursementRow>((r) => {
      const l = by.get(r.id);
      return { ...r, rail: l?.rail ?? null, reference: l?.stripeId ?? l?.txHash ?? l?.id ?? null };
    }),
  };
}

export type EmployeeRow = { id: string; name: string; phone: string; office: string; reimbursed: number; charges: number; pending: number; last: string | null };

export async function getEmployees(range: Range): Promise<EmployeeRow[]> {
  const c = await collections();
  const since = rangeStart(range).toISOString();
  const [emps, txs] = await Promise.all([
    c.employees.find({}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray(),
    c.transactions.find({ timestamp: { $gte: since } }, { projection: { _id: 0, id: 1, employeeId: 1, status: 1, timestamp: 1 } }).toArray(),
  ]);
  const decs = await c.decisions.find({ paidAt: { $gte: since } }, { projection: { _id: 0, employeeId: 1, amountPaid: 1 } }).toArray();
  return emps.map((e) => {
    const mine = txs.filter((t) => t.employeeId === e.id);
    return {
      id: e.id,
      name: e.name,
      phone: e.phone,
      office: e.office.city,
      reimbursed: decs.filter((d) => d.employeeId === e.id).reduce((s, d) => s + (d.amountPaid ?? 0), 0),
      charges: mine.length,
      pending: mine.filter((t) => t.status === "unsure" || t.status === "needs_approval").length,
      last: mine.map((t) => t.timestamp).sort().at(-1) ?? null,
    };
  });
}

export async function getCompanyName(): Promise<string> {
  try {
    const c = await collections();
    const co = await c.companies.findOne({}, { projection: { _id: 0, name: 1 } });
    return co?.name ?? "Acme Inc.";
  } catch {
    return "Acme Inc.";
  }
}

export async function countApprovals(): Promise<number> {
  try {
    const c = await collections();
    return await c.transactions.countDocuments({ status: "needs_approval" });
  } catch {
    return 0;
  }
}

export type LineItem = { name: string; quantity?: number; price: number };

export async function getLineItems(transactionId: string): Promise<LineItem[]> {
  const db = await getDb();
  const doc = await db.collection<{ transactionId: string; items: LineItem[] }>("line_items").findOne({ transactionId }, { projection: { _id: 0 } });
  return doc?.items ?? [];
}

export async function getLedgerRow(transactionId: string): Promise<LedgerRow | null> {
  const c = await collections();
  return c.payouts.findOne({ transactionId }, { projection: { _id: 0 } });
}
