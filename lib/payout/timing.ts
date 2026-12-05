// Latency from "buy" to "Paid back" text, stage by stage, per charge.
// Human wait (answering Y, snapping a receipt, a manager deciding) is measured separately so the
// system time can be held to the < 5s budget no matter how fast people reply.
import { deps } from "./deps";

export const LATENCY_BUDGET_MS = 5000;

export const STAGES = [
  "charge_received", // /api/charge got the buy
  "scored",
  "work_check_sent", // "Work expense? Reply Y or N"
  "reply_received", // employee answered
  "receipt_requested",
  "receipt_received",
  "policy_checked",
  "manager_requested",
  "manager_decided",
  "payout_sent", // money rail returned
  "paid_text_sent", // "Paid back $X" handed to Twilio
] as const;
export type Stage = (typeof STAGES)[number];

/** waits on a person, not on us */
const HUMAN_WAITS: [Stage, Stage][] = [
  ["work_check_sent", "reply_received"],
  ["receipt_requested", "receipt_received"],
  ["manager_requested", "manager_decided"],
];

export type Timing = {
  transactionId: string;
  marks: Partial<Record<Stage, string>>; // ISO
  createdAt: string;
};

export type TimingSummary = {
  transactionId: string;
  path: "auto" | "reply" | "receipt" | "manager";
  totalMs: number; // buy -> paid text, wall clock
  humanMs: number; // time spent waiting on people
  systemMs: number; // total - human: what the < 5s budget applies to
  withinBudget: boolean;
  stages: { stage: Stage; atMs: number }[]; // offsets from charge_received
  paidAt: string;
};

let indexed: Promise<unknown> | null = null;
async function timings() {
  const col = (await deps.db()).collection<Timing>("timings");
  indexed ??= col.createIndex({ transactionId: 1 }, { unique: true }).catch(() => (indexed = null));
  await indexed;
  return col;
}
export function resetTimingCache() {
  indexed = null;
}

/** Record when a stage happened (first time only). Never throws: timing must not break payouts. */
export async function mark(transactionId: string, stage: Stage, at: Date = deps.now()): Promise<void> {
  try {
    const col = await timings();
    const r = await col.updateOne(
      { transactionId, [`marks.${stage}`]: { $exists: false } },
      { $set: { [`marks.${stage}`]: at.toISOString() } },
    );
    if (r.matchedCount === 0 && !(await col.findOne({ transactionId }))) {
      await col
        .insertOne({ transactionId, marks: { [stage]: at.toISOString() }, createdAt: at.toISOString() })
        .catch(() => mark(transactionId, stage, at)); // lost a race with another first mark
    }
  } catch (e) {
    console.error(`[timing] ${transactionId} ${stage}`, e);
  }
}

export function summarize(t: Timing): TimingSummary | null {
  const ms = (s: Stage) => (t.marks[s] ? Date.parse(t.marks[s]!) : null);
  const start = ms("charge_received");
  const end = ms("paid_text_sent");
  if (start == null || end == null) return null;
  let humanMs = 0;
  for (const [a, b] of HUMAN_WAITS) {
    const x = ms(a);
    const y = ms(b);
    if (x != null && y != null && y > x) humanMs += y - x;
  }
  const totalMs = end - start;
  const systemMs = Math.max(0, totalMs - humanMs);
  const path = t.marks.manager_requested ? "manager" : t.marks.receipt_requested ? "receipt" : t.marks.reply_received ? "reply" : "auto";
  return {
    transactionId: t.transactionId,
    path,
    totalMs,
    humanMs,
    systemMs,
    withinBudget: systemMs < LATENCY_BUDGET_MS,
    stages: STAGES.filter((s) => t.marks[s]).map((s) => ({ stage: s, atMs: ms(s)! - start })),
    paidAt: t.marks.paid_text_sent!,
  };
}

export type LatencyReport = {
  budgetMs: number;
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
  withinBudgetRate: number | null;
  recent: TimingSummary[];
};

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

export async function latencyReport(limit = 50): Promise<LatencyReport> {
  const col = await timings();
  const rows = await col.find({ "marks.paid_text_sent": { $exists: true } }).sort({ createdAt: -1 }).limit(limit).toArray();
  const recent = rows.map(summarize).filter((x): x is TimingSummary => !!x);
  const sys = recent.map((r) => r.systemMs).sort((a, b) => a - b);
  return {
    budgetMs: LATENCY_BUDGET_MS,
    count: recent.length,
    p50Ms: sys.length ? pct(sys, 50) : null,
    p95Ms: sys.length ? pct(sys, 95) : null,
    withinBudgetRate: recent.length ? recent.filter((r) => r.withinBudget).length / recent.length : null,
    recent,
  };
}
