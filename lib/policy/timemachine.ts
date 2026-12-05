/**
 * Decision time machine. Server-only.
 *
 * Every policy decision is snapshotted with everything that produced it: the charge, the
 * receipt lines (and image key), the exact rules + policy version, the full running context
 * (spent today, trip, per diem rates, market price), the scoring agent's breakdown and
 * calendar match if there is one, and the result. The snapshot JSON lives on an Archil disk
 * (exreim/decisions/<day>/<id>.json); MongoDB keeps a small index to list them.
 *
 * Replay loads a snapshot and re-runs it through the bundled engine inside an Archil sandbox,
 * then diffs it against what was decided at the time. Same inputs + same engine = same money.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { loadSnapshot, replayInSandbox, storeSnapshot, type ReplayRun } from "@/lib/sponsors/archil";
import { evaluate, localDay } from "./engine";
import { RUNNER_HASH } from "./sandbox/runner.generated";
import { LineItem, PolicyRules, type PolicyContext, type PolicyResult, type PolicyTx } from "./types";

const TxSchema = z
  .object({
    id: z.string().optional(),
    employeeId: z.string().optional(),
    amount: z.number(),
    merchant: z.string(),
    category: z.string().optional(),
    timestamp: z.string().optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    nights: z.number().optional(),
    spentTodayInCategory: z.number().optional(),
  })
  .loose();

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ResultSchema = z.custom<PolicyResult>((v) => isObj(v) && typeof v.approvedAmount === "number" && typeof v.status === "string" && Array.isArray(v.excluded));
const CtxSchema = z.custom<PolicyContext>((v) => isObj(v));

export const PolicyVersion = z.object({
  /** sha256 of the compiled rules, first 12 hex chars */
  version: z.string(),
  updatedAt: z.string().nullable(),
  source: z.string().nullable(),
  text: z.string().nullable(),
});
export type PolicyVersion = z.infer<typeof PolicyVersion>;

export const DecisionSnapshot = z.object({
  id: z.string(),
  schema: z.literal(1),
  createdAt: z.string(),
  origin: z.enum(["live", "backtest", "demo"]),
  tx: TxSchema,
  items: z.array(LineItem).nullable(),
  rules: PolicyRules,
  policy: PolicyVersion,
  ctx: CtxSchema,
  result: ResultSchema,
  /** engine build the decision ran on (same hash as the Archil runner bundle) */
  engine: z.string(),
  receipt: z.object({ key: z.string(), provider: z.string() }).nullable(),
  /** scoring agent's calendar match, if it had one */
  calendar: z.unknown().nullable(),
  /** scoring agent's score breakdown, if it had one */
  score: z.unknown().nullable(),
  employee: z.object({ id: z.string().nullable(), name: z.string().nullable() }),
});
export type DecisionSnapshot = z.infer<typeof DecisionSnapshot>;

export type DecisionIndex = {
  id: string;
  createdAt: string;
  origin: DecisionSnapshot["origin"];
  txId: string | null;
  employeeId: string | null;
  employeeName: string | null;
  merchant: string;
  amount: number;
  status: PolicyResult["status"];
  approvedAmount: number;
  reason: string;
  policyVersion: string;
  engine: string;
  storage: { provider: "archil" | "mock"; key: string; sha256: string; bytes: number };
};

type IndexDoc = DecisionIndex & { _id: string; snapshot?: string };

export const rulesVersion = (rules: PolicyRules) => createHash("sha256").update(JSON.stringify(rules)).digest("hex").slice(0, 12);

const mem = globalThis as unknown as { __decisionIndex?: Map<string, IndexDoc> };
mem.__decisionIndex ??= new Map();

async function indexCollection() {
  if (!process.env.MONGODB_URI) return null;
  const { getDb } = await import("@/lib/db");
  return (await getDb()).collection<IndexDoc>("decisionSnapshots");
}

/** The scoring agent's view of the same charge (agent A's `decisions`), if there is one. */
async function scoringFor(txId: string | undefined): Promise<{ calendar: unknown; score: unknown; name: string | null }> {
  const none = { calendar: null, score: null, name: null };
  if (!txId || !process.env.MONGODB_URI) return none;
  try {
    const { collections } = await import("@/lib/db");
    const c = await collections();
    const d = await c.decisions.findOne({ transactionId: txId });
    if (!d) return none;
    const doc: Record<string, unknown> = { ...d };
    delete doc._id;
    const calendar = doc.calendarMatch ?? doc.calendar ?? doc.meeting ?? null;
    const score = doc.breakdown ?? doc.signals ?? doc.score ?? doc.scores ?? null;
    return { calendar, score: score ?? { tier: doc.tier ?? null, confidence: doc.confidence ?? null }, name: typeof doc.employeeName === "string" ? doc.employeeName : null };
  } catch (e) {
    console.error("[timemachine] scoring lookup failed", e);
    return none;
  }
}

export type RecordInput = {
  tx: PolicyTx;
  items?: LineItem[] | null;
  rules: PolicyRules;
  ctx: PolicyContext;
  result: PolicyResult;
  policy?: Partial<Omit<PolicyVersion, "version">>;
  origin?: DecisionSnapshot["origin"];
  receipt?: { key: string; provider: string } | null;
  calendar?: unknown;
  score?: unknown;
  employeeName?: string | null;
};

/** Snapshot one decision to Archil + index it. Never throws; returns null if nothing could be stored. */
export async function recordDecision(input: RecordInput): Promise<DecisionIndex | null> {
  try {
    const createdAt = new Date().toISOString();
    const version = rulesVersion(input.rules);
    const scoring = input.calendar !== undefined || input.score !== undefined ? { calendar: input.calendar ?? null, score: input.score ?? null, name: null } : await scoringFor(input.tx.id);
    const base = { tx: input.tx, items: input.items ?? null, version, createdAt, result: input.result };
    const id = `dec_${createHash("sha256").update(JSON.stringify(base)).digest("hex").slice(0, 16)}`;
    const snap: DecisionSnapshot = {
      id,
      schema: 1,
      createdAt,
      origin: input.origin ?? "live",
      tx: input.tx,
      items: input.items ?? null,
      rules: input.rules,
      policy: { version, updatedAt: input.policy?.updatedAt ?? null, source: input.policy?.source ?? null, text: input.policy?.text ?? null },
      ctx: input.ctx,
      result: input.result,
      engine: RUNNER_HASH,
      receipt: input.receipt ?? null,
      calendar: scoring.calendar,
      score: scoring.score,
      employee: { id: input.tx.employeeId ?? null, name: input.employeeName ?? scoring.name },
    };
    const json = JSON.stringify(snap);
    const day = localDay(input.tx.timestamp ?? createdAt, input.ctx.timezone ?? "America/New_York");
    const storage = await storeSnapshot(id, day, json);
    const index: IndexDoc = {
      _id: id,
      id,
      createdAt,
      origin: snap.origin,
      txId: input.tx.id ?? null,
      employeeId: input.tx.employeeId ?? null,
      employeeName: snap.employee.name,
      merchant: input.tx.merchant,
      amount: input.tx.amount,
      status: input.result.status,
      approvedAmount: input.result.approvedAmount,
      reason: input.result.reason,
      policyVersion: version,
      engine: RUNNER_HASH,
      storage,
      // the mock store is per-instance memory, so keep a copy where other instances can read it
      ...(storage.provider === "mock" ? { snapshot: json } : {}),
    };
    mem.__decisionIndex!.set(id, index);
    try {
      const col = await indexCollection();
      if (col) await col.replaceOne({ _id: id }, index, { upsert: true });
    } catch (e) {
      console.error("[timemachine] index write failed", e);
    }
    console.info(`[timemachine] ${id} ${input.tx.merchant} ${input.result.status} -> ${storage.provider}:${storage.key}`);
    return strip(index);
  } catch (e) {
    console.error("[timemachine] record failed", e);
    return null;
  }
}

function strip(d: IndexDoc): DecisionIndex {
  const { _id, snapshot, ...rest } = d;
  void _id;
  void snapshot;
  return rest;
}

export async function listDecisions(limit = 50): Promise<DecisionIndex[]> {
  const out = new Map<string, DecisionIndex>();
  try {
    const col = await indexCollection();
    if (col) for (const d of await col.find({}, { projection: { snapshot: 0 } }).sort({ createdAt: -1 }).limit(limit).toArray()) out.set(d.id, strip(d));
  } catch (e) {
    console.error("[timemachine] list failed", e);
  }
  for (const d of mem.__decisionIndex!.values()) if (!out.has(d.id)) out.set(d.id, strip(d));
  return [...out.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function getDecision(id: string): Promise<{ index: DecisionIndex; snapshot: DecisionSnapshot } | null> {
  let doc = mem.__decisionIndex!.get(id) ?? null;
  if (!doc) {
    try {
      const col = await indexCollection();
      doc = col ? await col.findOne({ _id: id }) : null;
    } catch (e) {
      console.error("[timemachine] index read failed", e);
    }
  }
  if (!doc) return null;
  const json = (await loadSnapshot(doc.storage.key)) ?? doc.snapshot ?? null;
  if (!json) return null;
  const parsed = DecisionSnapshot.safeParse(JSON.parse(json));
  if (!parsed.success) {
    console.error("[timemachine] snapshot failed validation", id, parsed.error.issues.slice(0, 3));
    return null;
  }
  return { index: strip(doc), snapshot: parsed.data };
}

export type Diff = { field: string; then: string; now: string };

export function diffResults(a: PolicyResult, b: PolicyResult): Diff[] {
  const fields: [string, (r: PolicyResult) => string][] = [
    ["status", (r) => r.status],
    ["approved", (r) => r.approvedAmount.toFixed(2)],
    ["excluded", (r) => r.excluded.map((e) => `${e.item}:${e.amount.toFixed(2)}`).join(", ") || "none"],
    ["flags", (r) => r.flags.join(" | ") || "none"],
    ["reason", (r) => r.reason],
  ];
  return fields.flatMap(([field, get]) => (get(a) === get(b) ? [] : [{ field, then: get(a), now: get(b) }]));
}

export type ReplayReport = {
  id: string;
  match: boolean;
  diffs: Diff[];
  original: PolicyResult;
  replayed: PolicyResult;
  sameEngine: boolean;
  snapshotEngine: string;
  sandbox: Omit<ReplayRun, "replays">;
  /** the same charge under today's active policy, same context */
  today: { version: string; result: PolicyResult; diffs: Diff[] } | null;
};

/** Re-run a stored decision exactly (Archil sandbox), and also under today's policy. */
export async function replayDecision(id: string, currentRules?: PolicyRules): Promise<ReplayReport | null> {
  const got = await getDecision(id);
  if (!got) return null;
  const s = got.snapshot;
  const run = await replayInSandbox([{ id: s.id, tx: s.tx, items: s.items, rules: s.rules, ctx: s.ctx }]);
  const replayed = run.replays.find((r) => r.id === s.id)?.result ?? evaluate(s.tx, s.items ?? undefined, s.rules, s.ctx);
  const diffs = diffResults(s.result, replayed);
  let today: ReplayReport["today"] = null;
  if (currentRules && rulesVersion(currentRules) !== s.policy.version) {
    const r = evaluate(s.tx, s.items ?? undefined, currentRules, s.ctx);
    today = { version: rulesVersion(currentRules), result: r, diffs: diffResults(s.result, r) };
  }
  const { replays, ...sandbox } = run;
  void replays;
  console.info(`[timemachine] replay ${id} on ${run.provider}: ${diffs.length ? "DIFFERS" : "identical"}`);
  return { id, match: diffs.length === 0, diffs, original: s.result, replayed, sameEngine: s.engine === run.runnerHash, snapshotEngine: s.engine, sandbox, today };
}
