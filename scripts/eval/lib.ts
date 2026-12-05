// Shared eval helpers: load the labeled set, build a realistic per-charge context, score, measure.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scoreTransaction } from "../../lib/scoring";
import type { ScoreResult, ScoringConfig, ScoringContext, Transaction } from "../../lib/scoring";

export type Label = "work" | "personal";
export type LabeledCharge = Transaction & { label: Label; note: string };
type Employee = {
  id: string;
  name: string;
  role?: string;
  office: ScoringContext["office"];
  calendarEvents: ScoringContext["calendarEvents"];
  receipts: NonNullable<ScoringContext["receipts"]>;
  feedback: { merchant: string; answer: string; timestamp: string }[];
};
export type Dataset = { employees: Employee[]; charges: LabeledCharge[] };

export function loadDataset(): Dataset {
  return JSON.parse(readFileSync(join(__dirname, "dataset.json"), "utf8"));
}

/**
 * What the agent would actually know when the charge arrives:
 * the employee's calendar + office + receipts, feedback given BEFORE this charge,
 * and only charges that already happened (no peeking at the hotel bill that posts later).
 */
export function contextFor(ds: Dataset, tx: LabeledCharge): ScoringContext {
  const emp = ds.employees.find((e) => e.id === tx.employeeId)!;
  const t = new Date(tx.timestamp).getTime();
  return {
    office: emp.office,
    role: emp.role,
    calendarEvents: emp.calendarEvents,
    trips: [],
    receipts: emp.receipts,
    feedback: emp.feedback
      .filter((f) => new Date(f.timestamp).getTime() < t)
      .map((f) => ({ ...f, employeeId: emp.id })),
    charges: ds.charges
      .filter((c) => c.employeeId === tx.employeeId && c.id !== tx.id && new Date(c.timestamp).getTime() <= t)
      .map(({ label: _l, note: _n, ...c }) => c),
  };
}

export type Row = { tx: LabeledCharge; r: ScoreResult };
export type Metrics = {
  n: number;
  autoAccuracy: number; // correct among charges we decided (work/personal)
  overallAccuracy: number; // unsure counted as wrong
  workPrecision: number;
  workRecall: number;
  personalPrecision: number;
  unsureRate: number;
  counts: { work: number; unsure: number; personal: number; workCorrect: number; personalCorrect: number };
};

export function score(ds: Dataset, charges: LabeledCharge[], config?: ScoringConfig): Row[] {
  return charges.map((tx) => {
    const { label: _l, note: _n, ...clean } = tx;
    return { tx, r: scoreTransaction(clean, contextFor(ds, tx), config ? { config } : {}) };
  });
}

export function metrics(rows: Row[]): Metrics {
  const work = rows.filter((x) => x.r.tier === "work");
  const pers = rows.filter((x) => x.r.tier === "personal");
  const unsure = rows.length - work.length - pers.length;
  const workCorrect = work.filter((x) => x.tx.label === "work").length;
  const personalCorrect = pers.filter((x) => x.tx.label === "personal").length;
  const decided = work.length + pers.length;
  const labeledWork = rows.filter((x) => x.tx.label === "work").length;
  return {
    n: rows.length,
    autoAccuracy: decided ? (workCorrect + personalCorrect) / decided : 0,
    overallAccuracy: (workCorrect + personalCorrect) / rows.length,
    workPrecision: work.length ? workCorrect / work.length : 1,
    workRecall: labeledWork ? workCorrect / labeledWork : 0,
    personalPrecision: pers.length ? personalCorrect / pers.length : 1,
    unsureRate: unsure / rows.length,
    counts: { work: work.length, unsure, personal: pers.length, workCorrect, personalCorrect },
  };
}

// deterministic split: tune on train, report holdout too
export function split(charges: LabeledCharge[]) {
  const train = charges.filter((_, i) => i % 3 !== 2);
  const test = charges.filter((_, i) => i % 3 === 2);
  return { train, test };
}

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
