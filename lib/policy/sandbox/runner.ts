/**
 * Backtest runner that executes inside an Archil sandbox (see lib/sponsors/archil.ts).
 * Bundled to plain JS by build.mjs -> runner.generated.ts, so the sandbox only needs `node`.
 *
 *   node runner.mjs job.json   ->   prints one JSON line: { ok, ms, summary, rows }
 */
import { readFileSync } from "node:fs";
import { runLedger, summarize, type EmployeeInfo, type LedgerTx } from "../ledger";
import type { LineItem, MarketPrice, PerDiemRates, PolicyRules } from "../types";

export type SandboxJob = {
  rules: PolicyRules;
  charges: LedgerTx[];
  employees: Record<string, EmployeeInfo>;
  items: Record<string, LineItem[]>;
  include: string[] | null;
  perDiemRates?: PerDiemRates;
  /** market prices by charge id (fairness check), resolved before the job is sent */
  market?: Record<string, MarketPrice>;
};

const started = Date.now();
const job = JSON.parse(readFileSync(process.argv[2], "utf8")) as SandboxJob;
const include = job.include ? new Set(job.include) : null;
const rows = runLedger(job.charges, {
  rules: job.rules,
  employees: job.employees,
  perDiemRates: job.perDiemRates,
  itemsFor: (t) => job.items[t.id],
  marketFor: (t) => job.market?.[t.id],
  include: include ? (t) => include.has(t.id) : undefined,
});
process.stdout.write(
  JSON.stringify({
    ok: true,
    ms: Date.now() - started,
    node: process.version,
    summary: summarize(rows),
    rows: rows.map((r) => ({ id: r.tx.id, status: r.result.status, approvedAmount: r.result.approvedAmount })),
  }),
);
