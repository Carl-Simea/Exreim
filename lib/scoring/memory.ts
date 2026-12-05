// Per-employee, per-merchant feedback memory ("was this for work? Y/N").
// Backend: Cognee if COGNEE_API_KEY is set, else MongoDB (MONGODB_URI), else in-process.
// The scoring math (recency weighting + learned override) is backend-independent: feedbackStats().

import { merchantsMatch } from "./geo";
import { getScoringDb } from "./mongo";
import type { Feedback } from "./types";

export type FeedbackEvent = {
  employeeId: string;
  merchant: string; // canonical merchant name (resolveMerchant().name)
  answer: "Y" | "N";
  timestamp: string; // ISO
  transactionId?: string;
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
};

/**
 * Recency-weighted Y share for one employee + merchant.
 * weight = 0.5 ^ (ageDays / halfLifeDays), so an answer from 2 half-lives ago counts 1/4.
 * learned: at least `learnAfter` answers one way, the latest answer agrees, and the weighted share is >= 0.75 that way.
 */
export function feedbackStats(
  feedback: Feedback[],
  merchant: string,
  opts: { employeeId?: string; now?: string; halfLifeDays?: number; learnAfter?: number; aliases?: string[] } = {}
): FeedbackStats {
  const now = opts.now ? new Date(opts.now).getTime() : Date.now();
  const half = opts.halfLifeDays ?? 60;
  const learnAfter = opts.learnAfter ?? 3;
  const names = [merchant, ...(opts.aliases ?? [])];

  const rows = feedback
    .filter((f) => !opts.employeeId || !f.employeeId || f.employeeId === opts.employeeId)
    .filter((f) => names.some((n) => merchantsMatch(f.merchant, n)))
    .filter((f) => !f.timestamp || new Date(f.timestamp).getTime() <= now)
    .map((f) => ({ a: normalizeAnswer(f.answer), t: f.timestamp ? new Date(f.timestamp).getTime() : now }))
    .filter((r): r is { a: "Y" | "N"; t: number } => r.a !== null)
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
  if (yes >= learnAfter && last === "Y" && value >= 0.75) learned = "work";
  else if (no >= learnAfter && last === "N" && value <= 0.25) learned = "personal";
  return { yes, no, value, learned };
}

export function toFeedback(events: FeedbackEvent[]): Feedback[] {
  return events.map((e) => ({ merchant: e.merchant, answer: e.answer, employeeId: e.employeeId, timestamp: e.timestamp }));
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
    const db = await getScoringDb();
    if (!db) throw new Error("mongo unavailable");
    await db.collection("merchant_feedback").insertOne({ ...ev });
  }
  async history(employeeId: string) {
    const db = await getScoringDb();
    if (!db) return [];
    const docs = await db
      .collection("merchant_feedback")
      .find({ employeeId }, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .limit(500)
      .toArray();
    return docs as FeedbackEvent[];
  }
}

/**
 * Cognee: each answer is added as a small text record to a per-employee dataset, then cognified,
 * so the agent's memory graph knows "Nyla expenses Blue Bottle for team coffee".
 * Exact counts for scoring come from searching those records back (parsed JSON lines),
 * merged with what this process wrote, since graph search is fuzzy.
 */
export class CogneeFeedbackMemory implements FeedbackMemory {
  readonly backend = "cognee" as const;
  private local = new InMemoryFeedbackMemory();
  private base = (process.env.COGNEE_API_URL || "https://api.cognee.ai").replace(/\/$/, "");

  private headers(json = true): Record<string, string> {
    const h: Record<string, string> = { "X-Api-Key": process.env.COGNEE_API_KEY ?? "" };
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  private dataset(employeeId: string) {
    return `reimburse_feedback_${employeeId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
  }

  async record(ev: FeedbackEvent) {
    await this.local.record(ev);
    const line = `FEEDBACK ${JSON.stringify(ev)} | employee ${ev.employeeId} marked a charge at ${ev.merchant} as ${ev.answer === "Y" ? "work" : "personal"}`;
    const form = new FormData();
    form.append("data", new Blob([line], { type: "text/plain" }), `${ev.transactionId ?? Date.now()}.txt`);
    form.append("datasetName", this.dataset(ev.employeeId));
    const res = await fetch(`${this.base}/api/v1/add`, { method: "POST", headers: this.headers(false), body: form });
    if (!res.ok) throw new Error(`cognee add ${res.status}`);
    // cognify in the background, don't block the SMS reply on graph building
    fetch(`${this.base}/api/v1/cognify`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ datasets: [this.dataset(ev.employeeId)] }),
    }).catch(() => {});
  }

  async history(employeeId: string) {
    const mine = await this.local.history(employeeId);
    let remote: FeedbackEvent[] = [];
    try {
      const res = await fetch(`${this.base}/api/v1/search`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ searchType: "CHUNKS", query: `FEEDBACK employee ${employeeId}`, datasets: [this.dataset(employeeId)], topK: 200 }),
      });
      if (res.ok) remote = parseFeedbackLines(JSON.stringify(await res.json()), employeeId);
    } catch {
      /* fall back to local */
    }
    const seen = new Set<string>();
    return [...remote, ...mine].filter((e) => {
      const k = `${e.transactionId ?? ""}|${e.merchant}|${e.timestamp}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

export function parseFeedbackLines(text: string, employeeId: string): FeedbackEvent[] {
  const out: FeedbackEvent[] = [];
  const re = /FEEDBACK (\{.*?\})/g;
  const unescaped = text.replace(/\\"/g, '"');
  for (const m of unescaped.matchAll(re)) {
    try {
      const ev = JSON.parse(m[1]) as FeedbackEvent;
      if (ev.employeeId === employeeId && ev.merchant && (ev.answer === "Y" || ev.answer === "N")) out.push(ev);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Wraps a backend so a failing remote never breaks scoring: falls back to in-process. */
class SafeMemory implements FeedbackMemory {
  private fallback = new InMemoryFeedbackMemory();
  constructor(private inner: FeedbackMemory) {}
  get backend() {
    return this.inner.backend;
  }
  async record(ev: FeedbackEvent) {
    await this.fallback.record(ev);
    try {
      await this.inner.record(ev);
    } catch (err) {
      console.warn(`[scoring] ${this.inner.backend} memory write failed:`, (err as Error).message);
    }
  }
  async history(employeeId: string) {
    try {
      const rows = await this.inner.history(employeeId);
      const local = await this.fallback.history(employeeId);
      const keys = new Set(rows.map((r) => `${r.transactionId}|${r.timestamp}`));
      return [...rows, ...local.filter((r) => !keys.has(`${r.transactionId}|${r.timestamp}`))];
    } catch {
      return this.fallback.history(employeeId);
    }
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

/** Call this when an employee answers the Y/N text. merchant can be the raw descriptor or clean name. */
export async function recordFeedback(ev: Omit<FeedbackEvent, "answer" | "timestamp"> & { answer: string; timestamp?: string }) {
  const answer = normalizeAnswer(ev.answer);
  if (!answer) throw new Error(`unrecognized answer "${ev.answer}"`);
  await getMemory().record({ ...ev, answer, timestamp: ev.timestamp ?? new Date().toISOString() });
}
