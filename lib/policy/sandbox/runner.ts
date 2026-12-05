/**
 * Policy runner that executes inside an Archil sandbox (see lib/sponsors/archil.ts).
 * Bundled to plain JS by build.mjs -> runner.generated.ts, so the sandbox only needs `node`.
 *
 *   node runner.mjs job.json   ->   prints one JSON line
 *
 * Two jobs:
 *   backtest  { rules, charges, ... }               -> { ok, ms, summary, rows }
 *   replay    { mode: "replay", decisions: [...] }  -> { ok, ms, replays: [{ id, result }] }
 * Replay re-runs a stored decision from its snapshot (charge, receipt, rules, full context)
 * through this exact engine build, so the time machine can prove it gets the same answer.
 */
import { readFileSync } from "node:fs";
import { evaluate } from "../engine";
import { runLedger, summarize, type EmployeeInfo, type LedgerTx } from "../ledger";
import type { LineItem, MarketPrice, PerDiemRates, PolicyContext, PolicyRules, PolicyTx } from "../types";

export type SandboxJob = {
  mode?: "backtest";
  rules: PolicyRules;
  charges: LedgerTx[];
  employees: Record<string, EmployeeInfo>;
  items: Record<string, LineItem[]>;
  include: string[] | null;
  perDiemRates?: PerDiemRates;
  /** market prices by charge id (fairness check), resolved before the job is sent */
  market?: Record<string, MarketPrice>;
};

export type ReplayInput = { id: string; tx: PolicyTx; items: LineItem[] | null; rules: PolicyRules; ctx: PolicyContext };
export type ReplayJob = { mode: "replay"; decisions: ReplayInput[] };

const started = Date.now();
const job = JSON.parse(readFileSync(process.argv[2], "utf8")) as SandboxJob | ReplayJob;

if (job.mode === "replay") {
  const replays = job.decisions.map((d) => ({ id: d.id, result: evaluate(d.tx, d.items ?? undefined, d.rules, d.ctx) }));
  process.stdout.write(JSON.stringify({ ok: true, ms: Date.now() - started, node: process.version, replays }));
} else {
  const include = job.include ? new Set(job.include) : null;
  const rows = runLedger(job.charges, {
    rules: job.rules,
    employees: job.employees,
    perDiemRates: job.perDiemRates,
    itemsFor: (t) => job.items[t.id],
    include: include ? (t) => include.has(t.id) : undefined,
    marketFor: (t) => job.market?.[t.id],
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
}
