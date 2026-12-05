// Per-employee, per-merchant feedback memory ("was this for work? Y/N").
// Backend: Cognee if COGNEE_API_KEY is set, else MongoDB (MONGODB_URI), else in-process.
// The scoring math (recency weighting + learned override) is backend-independent: feedbackStats().

import { merchantsMatch } from "./geo";
import { resolveMerchantSync } from "./merchant";
import { cogneeRecall, cogneeRemember } from "../sponsors/cognee";
import { getDb } from "../sponsors/mongodb";
import type { Feedback } from "./types";

export type FeedbackEvent = {
  employeeId: string;
  merchant: string; // canonical merchant name (resolveMerchant().name)
  answer: "Y" | "N";
  timestamp: string; // ISO
  transactionId?: string;
  amount?: number;
};

export interface FeedbackMemory {
  readonly backend: "cognee" | "mongo" | "memory";
  record(ev: FeedbackEvent): Promise<void>;
  history(employeeId: string): Promise<FeedbackEvent[]>;
}

const YES = /^(y|yes|work|true|1)$/i;
const NO = /^(n|no|personal|false|0)$/i;

export function normalizeAnswer(a: string): "Y" | "N" | null {
  const s = String(a).trim();
  if (YES.test(s)) return "Y";
  if (NO.test(s)) return "N";
  return null;
}

// ---------- scoring math ----------

export type FeedbackStats = {
  yes: number;
  no: number;
  value: number | null; // recency-weighted share of Y answers, null = no history
  learned?: "work" | "personal"; // 3+ consistent answers, latest agrees
  // would be learned "work", but this charge is far smaller than anything approved there (solo latte vs team round)
  amountMismatch?: { approvedMin: number };
};

/**
 * Recency-weighted Y share for one employee + merchant.
 * weight = 0.5 ^ (ageDays / halfLifeDays), so an answer from 2 half-lives ago counts 1/4.
 * learned: at least `learnAfter` answers one way, the latest answer agrees, and the weighted share is >= 0.9 that way (a mixed history means the merchant is mixed, so it stays a normal signal).
 */
export function feedbackStats(
  feedback: Feedback[],
  merchant: string,
  opts: { employeeId?: string; now?: string; halfLifeDays?: number; learnAfter?: number; aliases?: string[]; amount?: number } = {}
): FeedbackStats {
  const now = opts.now ? new Date(opts.now).getTime() : Date.now();
  const half = opts.halfLifeDays ?? 60;
  const learnAfter = opts.learnAfter ?? 3;
  const names = [merchant, ...(opts.aliases ?? [])];

  const rows = feedback
    .filter((f) => !opts.employeeId || !f.employeeId || f.employeeId === opts.employeeId)
    .filter((f) => names.some((n) => merchantsMatch(f.merchant, n)))
    .filter((f) => !f.timestamp || new Date(f.timestamp).getTime() <= now)
    .map((f) => ({ a: normalizeAnswer(f.answer), t: f.timestamp ? new Date(f.timestamp).getTime() : now, amount: f.amount }))
    .filter((r): r is { a: "Y" | "N"; t: number; amount: number | undefined } => r.a !== null)
    .sort((x, y) => x.t - y.t);

  if (!rows.length) return { yes: 0, no: 0, value: null };

  let wy = 0;
  let wt = 0;
  for (const r of rows) {
    const ageDays = Math.max(0, (now - r.t) / 86_400_000);
    const w = Math.pow(0.5, ageDays / half);
    wt += w;
    if (r.a === "Y") wy += w;
  }
  const yes = rows.filter((r) => r.a === "Y").length;
  const no = rows.length - yes;
  const value = wt > 0 ? wy / wt : yes / rows.length;
  const last = rows[rows.length - 1].a;

  let learned: FeedbackStats["learned"];
  let amountMismatch: FeedbackStats["amountMismatch"];
  if (yes >= learnAfter && last === "Y" && value >= 0.9) {
    // only auto-approve charges that look like the approved ones: under half the smallest approved amount doesn't count
    const approved = rows.filter((r) => r.a === "Y" && typeof r.amount === "number").map((r) => r.amount as number);
    const approvedMin = approved.length ? Math.min(...approved) : 0;
    if (opts.amount != null && approved.length > 0 && opts.amount < approvedMin * 0.5) amountMismatch = { approvedMin };
    else learned = "work";
  } else if (no >= learnAfter && last === "N" && value <= 0.1) learned = "personal";
  return { yes, no, value, learned, amountMismatch };
}

export function toFeedback(events: FeedbackEvent[]): Feedback[] {
  return events.map((e) => ({ merchant: e.merchant, answer: e.answer, employeeId: e.employeeId, timestamp: e.timestamp, amount: e.amount }));
}

// ---------- backends ----------

export class InMemoryFeedbackMemory implements FeedbackMemory {
  readonly backend = "memory" as const;
  private rows: FeedbackEvent[] = [];
  async record(ev: FeedbackEvent) {
    this.rows.push(ev);
  }
  async history(employeeId: string) {
    return this.rows.filter((r) => r.employeeId === employeeId);
  }
}

export class MongoFeedbackMemory implements FeedbackMemory {
  readonly backend = "mongo" as const;
  async record(ev: FeedbackEvent) {
    const db = await getDb();
    if (!db) throw new Error("mongo unavailable");
    await db.collection<FeedbackEvent>("merchant_feedback").insertOne({ ...ev });
  }
  async history(employeeId: string): Promise<FeedbackEvent[]> {
    const db = await getDb();
    if (!db) return [];
    return db
      .collection<FeedbackEvent>("merchant_feedback")
      .find({ employeeId }, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .limit(500)
      .toArray();
  }
}

export class CogneeFeedbackMemory implements FeedbackMemory {
  readonly backend = "cognee" as const;
  async record(ev: FeedbackEvent) {
    await cogneeRemember(ev);
  }
  async history(employeeId: string): Promise<FeedbackEvent[]> {
    return cogneeRecall(employeeId);
  }
}

/** Never lets a remote backend break scoring: writes are mirrored in-process, reads fall back. */
class SafeMemory implements FeedbackMemory {
  private local = new InMemoryFeedbackMemory();
  constructor(private inner: FeedbackMemory) {}
  get backend() {
    return this.inner.backend;
  }
  async record(ev: FeedbackEvent) {
    await this.local.record(ev);
    try {
      await this.inner.record(ev);
    } catch (err) {
      console.warn(`[scoring] ${this.inner.backend} memory write failed:`, (err as Error).message);
    }
  }
  async history(employeeId: string) {
    const local = await this.local.history(employeeId);
    let remote: FeedbackEvent[] = [];
    try {
      remote = await this.inner.history(employeeId);
    } catch (err) {
      console.warn(`[scoring] ${this.inner.backend} memory read failed:`, (err as Error).message);
    }
    const key = (e: FeedbackEvent) => `${e.transactionId ?? ""}|${e.merchant}|${e.timestamp}`;
    const seen = new Set(remote.map(key));
    return [...remote, ...local.filter((e) => !seen.has(key(e)))];
  }
}

const g = globalThis as unknown as { _scoringMemory?: FeedbackMemory };

export function getMemory(): FeedbackMemory {
  if (!g._scoringMemory) {
    const inner: FeedbackMemory = process.env.COGNEE_API_KEY
      ? new CogneeFeedbackMemory()
      : process.env.MONGODB_URI
        ? new MongoFeedbackMemory()
        : new InMemoryFeedbackMemory();
    g._scoringMemory = inner.backend === "memory" ? inner : new SafeMemory(inner);
  }
  return g._scoringMemory;
}

/** Call when an employee answers the Y/N text. merchant may be the raw descriptor; it's canonicalized. */
export async function recordFeedback(ev: {
  employeeId: string;
  merchant: string;
  answer: string;
  timestamp?: string;
  transactionId?: string;
  amount?: number;
}): Promise<FeedbackEvent> {
  const answer = normalizeAnswer(ev.answer);
  if (!answer) throw new Error(`unrecognized answer "${ev.answer}"`);
  const row: FeedbackEvent = {
    ...ev,
    merchant: resolveMerchantSync(ev.merchant).name,
    answer,
    timestamp: ev.timestamp ?? new Date().toISOString(),
  };
  await getMemory().record(row);
  return row;
}
