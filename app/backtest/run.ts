/**
 * Turns (data, rules) into what the backtest screen shows. Server-only, pure given its inputs.
 * Charges labelled personal are skipped: the scoring agent never sends them to policy.
 */
import { runLedger, summarize, type BacktestSummary, type LedgerOptions, type LedgerRow, type LedgerTx } from "@/lib/policy/ledger";
import { estimateMarket, marketKey, marketQuery } from "@/lib/policy/market";
import type { SandboxJob } from "@/lib/policy/sandbox/runner";
import type { Excluded, Fairness, LineItem, MarketPrice, PerDiemRates, PolicyRules, PolicyStatus } from "@/lib/policy/types";
import type { BacktestData } from "./data";

export type BacktestRow = {
  id: string;
  ts: string;
  employee: string;
  merchant: string;
  category: string | null;
  amount: number;
  approved: number;
  status: PolicyStatus;
  reason: string;
  excluded: Excluded[];
  flags: string[];
  perDiemCity: string | null;
  onTrip: boolean;
  items: LineItem[] | null;
  label: "work" | "personal" | "unsure" | null;
  fairness: Fairness | null;
};

/** live Nimble prices by marketKey (cached pulls); everything else uses the estimate model */
export type MarketPrices = Record<string, MarketPrice>;

/** hotels/flights → market price. Records what it handed out so the Archil sandbox gets the same numbers. */
function marketResolver(rules: PolicyRules, prices: MarketPrices = {}) {
  const used: Record<string, MarketPrice> = {};
  const fn: NonNullable<LedgerOptions<LedgerTx>["marketFor"]> = (tx, items, ctx) => {
    const q = marketQuery(tx, items, rules, ctx);
    if (!q) return null;
    const live = prices[marketKey(q)];
    const price = live ? { ...live, units: q.kind === "hotel" ? q.nights : 1 } : estimateMarket(q);
    used[tx.id] = price;
    return price;
  };
  return { fn, used };
}

export type WeekBucket = { start: string; paid: number; trimmed: number; held: number };

export type BacktestView = {
  summary: BacktestSummary;
  rows: Record<"all" | PolicyStatus, BacktestRow[]>;
  weeks: WeekBucket[];
  skipped: { count: number; amount: number };
  meta: {
    source: BacktestData["source"];
    labelSource: BacktestData["labelSource"];
    receipts: BacktestData["receipts"];
    employees: number;
    charges: number;
    from: string | null;
    to: string | null;
    note?: string;
  };
  ms: number;
};

const ROWS_PER_TAB = 60;

export function includeFor(data: BacktestData): (id: string) => boolean {
  if (data.labelSource === "none") return () => true;
  return (id) => data.labels[id] !== "personal";
}

function ledger(data: BacktestData, rules: PolicyRules, perDiemRates?: PerDiemRates, prices?: MarketPrices) {
  const include = includeFor(data);
  const market = marketResolver(rules, prices);
  const rows = runLedger(data.charges, {
    rules,
    employees: Object.fromEntries(Object.entries(data.employees).map(([id, e]) => [id, e.info])),
    itemsFor: (t) => data.items[t.id],
    include: (t) => include(t.id),
    perDiemRates,
    marketFor: market.fn,
  });
  return { rows, market: market.used };
}

/** One charge's full ledger row (tx, receipt, context, result), for snapshotting. */
export function ledgerRow(data: BacktestData, rules: PolicyRules, txId: string, perDiemRates?: PerDiemRates, prices?: MarketPrices): LedgerRow | null {
  return ledger(data, rules, perDiemRates, prices).rows.find((r) => r.tx.id === txId) ?? null;
}

/** The decisions most worth showing in the time machine: one of each kind, biggest first. */
export function interestingIds(data: BacktestData, rules: PolicyRules, perDiemRates?: PerDiemRates, prices?: MarketPrices, n = 6): string[] {
  const rows = ledger(data, rules, perDiemRates, prices).rows;
  const pick = (f: (r: LedgerRow) => boolean) => rows.filter(f).sort((a, b) => b.tx.amount - a.tx.amount)[0];
  const chosen = [
    pick((r) => r.result.excluded.some((e) => e.kind === "banned")),
    pick((r) => r.result.excluded.some((e) => e.kind === "personal")),
    pick((r) => r.result.fairness?.verdict === "high"),
    pick((r) => Boolean(r.result.fairness) && r.result.fairness?.verdict === "fair"),
    pick((r) => Boolean(r.result.perDiemCity) && r.result.status === "partial"),
    pick((r) => r.result.status === "rejected"),
    pick((r) => r.result.status === "approved"),
  ].filter((r): r is LedgerRow => Boolean(r));
  return [...new Set(chosen.map((r) => r.tx.id))].slice(0, n);
}

export function runView(data: BacktestData, rules: PolicyRules, perDiemRates?: PerDiemRates, prices?: MarketPrices): BacktestView {
  const started = performance.now();
  const include = includeFor(data);
  const { rows } = ledger(data, rules, perDiemRates, prices);
  const summary = summarize(rows);

  const skippedTx = data.charges.filter((c) => !include(c.id));
  const toRow = (r: LedgerRow): BacktestRow => ({
    id: r.tx.id,
    ts: r.tx.timestamp,
    employee: data.employees[r.tx.employeeId]?.name ?? r.tx.employeeId,
    merchant: r.tx.merchant,
    category: r.result.category,
    amount: r.result.amount,
    approved: r.result.approvedAmount,
    status: r.result.status,
    reason: r.result.reason,
    excluded: r.result.excluded,
    flags: r.result.flags,
    perDiemCity: r.result.perDiemCity,
    onTrip: Boolean(r.ctx.onTrip),
    items: r.items ?? null,
    label: data.labels[r.tx.id] ?? null,
    fairness: r.result.fairness,
  });

  const by = (s: PolicyStatus) => rows.filter((r) => r.result.status === s);
  const top = (xs: LedgerRow[]) => [...xs].sort((a, b) => b.tx.timestamp.localeCompare(a.tx.timestamp)).slice(0, ROWS_PER_TAB).map(toRow);
  // "All" leads with the decisions worth explaining: anything not paid in full, then the biggest.
  const interesting = [...rows].sort((a, b) => Number(a.result.status === "approved") - Number(b.result.status === "approved") || b.tx.amount - a.tx.amount);

  return {
    summary,
    rows: {
      all: interesting.slice(0, ROWS_PER_TAB).map(toRow),
      approved: top(by("approved")),
      partial: top(by("partial")),
      flagged: top(by("flagged")),
      rejected: top(by("rejected")),
    },
    weeks: weekly(rows),
    skipped: { count: skippedTx.length, amount: Math.round(skippedTx.reduce((s, t) => s + t.amount, 0) * 100) / 100 },
    meta: {
      source: data.source,
      labelSource: data.labelSource,
      receipts: data.receipts,
      employees: Object.keys(data.employees).length,
      charges: data.charges.length,
      from: data.charges[0]?.timestamp ?? null,
      to: data.charges[data.charges.length - 1]?.timestamp ?? null,
      note: data.note,
    },
    ms: Math.round(performance.now() - started),
  };
}

function weekly(rows: LedgerRow[]): WeekBucket[] {
  const buckets = new Map<string, WeekBucket>();
  for (const r of rows) {
    const d = new Date(r.tx.timestamp);
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // Monday
    const k = d.toISOString();
    const b = buckets.get(k) ?? { start: k, paid: 0, trimmed: 0, held: 0 };
    if (r.result.allowed) {
      b.paid += r.result.approvedAmount;
      b.trimmed += r.result.amount - r.result.approvedAmount;
    } else if (r.result.status === "flagged") b.held += r.result.amount;
    else b.trimmed += r.result.amount;
    buckets.set(k, b);
  }
  return [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start)).map((b) => ({ ...b, paid: Math.round(b.paid), trimmed: Math.round(b.trimmed), held: Math.round(b.held) }));
}

export function sandboxJob(data: BacktestData, rules: PolicyRules, perDiemRates?: PerDiemRates, prices?: MarketPrices): SandboxJob {
  const include = includeFor(data);
  const { market } = ledger(data, rules, perDiemRates, prices);
  return {
    market,
    rules,
    charges: data.charges,
    employees: Object.fromEntries(Object.entries(data.employees).map(([id, e]) => [id, e.info])),
    items: data.items,
    include: data.charges.filter((c) => include(c.id)).map((c) => c.id),
    perDiemRates,
  };
}
