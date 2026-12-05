// The payouts ledger. Money only ever moves for a row that is already in here.
import type { Collection } from "mongodb";
import { deps } from "./deps";

export type LedgerStatus =
  | "pending" // reserved, counts toward the daily cap, about to pay
  | "needs_approval" // over a hard limit, waiting on a manager
  | "approved" // manager said yes, about to pay
  | "paying" // claimed by exactly one worker, rail call in flight
  | "paid"
  | "failed" // rail call threw; a manager can retry it from /api/approve
  | "rejected"; // policy covered $0, or a manager said no

export type Rail = "stripe" | "usdc" | "mock";

export type PolicySnapshot = {
  requestedAmount: number;
  approvedAmount: number;
  excluded: { item: string; reason: string; amount?: number; kind?: string }[];
  category: string | null;
  message: string;
  receipt: boolean; // decided with receipt line items
  /** policy status from agent D: approved | partial | flagged | rejected */
  status?: string;
  /** reasons policy wants a human to look (weekend, uncategorized...) */
  flags?: string[];
};

/** One line of a row's audit trail: what happened, when, and why. Shown on the dashboard. */
export type LedgerEvent = { at: string; status: LedgerStatus; note: string; by?: string };

export type LedgerRow = {
  id: string;
  /** one row per key, enforced by a unique index. default: `tx:<transactionId>` */
  idempotencyKey: string;
  employeeId: string;
  transactionId?: string;
  amount: number;
  reason: string;
  policy: PolicySnapshot | null;
  status: LedgerStatus;
  rail?: Rail;
  stripeId?: string;
  txHash?: string;
  link?: string;
  managerPhone?: string;
  decidedBy?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
  /** append-only: every status change with its reason */
  history: LedgerEvent[];
  /** finance-ops export (Monk) */
  monk?: { status: "exported" | "mocked" | "failed"; recordId?: string; error?: string; at: string };
  /** client rebill raised for this payout (Monk AR) */
  rebill?: { invoiceNumber: string; clientName: string; amount: number; status: "created" | "mocked" | "failed" };
};

export const DAY_MS = 24 * 60 * 60 * 1000;

let indexes: Promise<unknown> | null = null;

export async function ledger(): Promise<Collection<LedgerRow>> {
  const col = (await deps.db()).collection<LedgerRow>("payouts");
  indexes ??= Promise.all([
    col.createIndex({ idempotencyKey: 1 }, { unique: true }),
    col.createIndex({ id: 1 }, { unique: true }),
    col.createIndex({ employeeId: 1, createdAt: -1 }),
  ]).catch((e) => {
    indexes = null;
    throw e;
  });
  await indexes;
  return col;
}

/** tests: forget cached index creation when the db is swapped */
export function resetLedgerCache() {
  indexes = null;
}

export const isDuplicateKey = (e: unknown) =>
  !!e && typeof e === "object" && (e as { code?: number }).code === 11000;

export const newPayoutId = () => `po_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

/** Dollars that count against an employee's rolling 24h cap: everything reserved or paid. */
export async function paidInWindow(employeeId: string, opts: { category?: string } = {}): Promise<number> {
  const col = await ledger();
  const since = new Date(deps.now().getTime() - DAY_MS).toISOString();
  const rows = await col
    .find({
      employeeId,
      ...(opts.category ? { "policy.category": opts.category } : {}),
      $or: [
        { status: { $in: ["pending", "approved", "paying"] }, createdAt: { $gte: since } },
        { status: "paid", paidAt: { $gte: since } },
      ],
    })
    .toArray();
  return Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
}

export const event = (status: LedgerStatus, note: string, by?: string): LedgerEvent => ({
  at: deps.now().toISOString(),
  status,
  note,
  ...(by ? { by } : {}),
});
