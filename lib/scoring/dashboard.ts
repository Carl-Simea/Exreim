// Server-side entry points for agent A's dashboard. Call from server components / route handlers.
//   getMerchantCard(tx)      -> You.com / Atlas vector "source card" for one charge
//   getClientGraphData()     -> employee <-> client <-> project <-> merchant graph (+ Cognee sync status)
//   getScoreBreakdown(tx)    -> per-signal bars (re-exported from ./index)
import { COGNEE_BADGE, cogneeConfigured, cogneeSyncGraph, type GraphSync } from "../sponsors/cognee";
import { getDb } from "../sponsors/mongodb";
import { merchantSourceCard, type MerchantSourceCard, type PoweredBy } from "./cards";
import { buildContext, EmployeeDoc, EventDoc, FeedbackDoc, parseAll, ReceiptDoc, TxDoc, type Docs } from "./context";
import { buildClientGraph, graphFacts, type ClientGraph } from "./graph";
import { scoreTransaction } from "./index";
import { resolveMerchant } from "./merchant";
import type { ScoringContext, Transaction } from "./types";

export { getScoreBreakdown } from "./index";

export async function getMerchantCard(tx: Transaction): Promise<MerchantSourceCard> {
  const [m, office] = await Promise.all([resolveMerchant(tx.merchant, tx.category), officeFor(tx.employeeId)]);
  return merchantSourceCard(tx, m, office ?? undefined);
}

async function officeFor(employeeId: string): Promise<{ lat: number; lng: number } | null> {
  const db = await getDb();
  if (!db) return null;
  const emp = EmployeeDoc.safeParse(await db.collection("employees").findOne({ id: employeeId }).catch(() => null));
  return emp.success ? emp.data.office : null;
}

export type ClientGraphData = {
  graph: ClientGraph;
  cognee: GraphSync;
  poweredBy: PoweredBy;
  source: "mongodb" | "demo";
};

const g = globalThis as unknown as { _graphCache?: { at: number; data: ClientGraphData }; _graphSyncedAt?: number };
const CACHE_MS = 60_000;
const SYNC_EVERY_MS = 5 * 60_000;

/** Graph over the last `days` of charges. Cached 60s; pushed to Cognee at most every 5 min. */
export async function getClientGraphData(opts: { days?: number; limit?: number } = {}): Promise<ClientGraphData> {
  if (g._graphCache && Date.now() - g._graphCache.at < CACHE_MS) return g._graphCache.data;

  const loaded = (await loadFromMongo(opts.days ?? 90, opts.limit ?? 2000)) ?? (await loadDemo());
  const scored = loaded.charges.map((tx) => {
    const ctx = loaded.contexts.get(tx.employeeId);
    return { tx, result: scoreTransaction(tx, ctx ?? EMPTY_CTX) };
  });
  const graph = buildClientGraph({
    employees: [...loaded.contexts.entries()].map(([id, context]) => ({ id, name: loaded.names.get(id) ?? id, context })),
    scored,
  });

  let cognee: GraphSync = { synced: false, facts: graph.edges.length, mode: cogneeConfigured() ? "cognee" : "mock" };
  if (cogneeConfigured() && (!g._graphSyncedAt || Date.now() - g._graphSyncedAt > SYNC_EVERY_MS)) {
    cognee = await cogneeSyncGraph(graphFacts(graph));
    if (cognee.synced) g._graphSyncedAt = Date.now();
  } else if (g._graphSyncedAt) {
    cognee = { synced: true, facts: graph.edges.length, mode: "cognee" };
  }

  const data: ClientGraphData = {
    graph,
    cognee,
    poweredBy: { sponsor: "Cognee", label: COGNEE_BADGE.label, live: cognee.mode === "cognee" && cognee.synced },
    source: loaded.source,
  };
  g._graphCache = { at: Date.now(), data };
  return data;
}

const EMPTY_CTX: ScoringContext = { calendarEvents: [], trips: [], office: { lat: 0, lng: 0, workHours: { start: 9, end: 18 } }, feedback: [] };

type Loaded = { charges: Transaction[]; contexts: Map<string, ScoringContext>; names: Map<string, string>; source: "mongodb" | "demo" };

async function loadFromMongo(days: number, limit: number): Promise<Loaded | null> {
  const db = await getDb();
  if (!db) return null;
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [emps, events, txs, receipts, feedback] = await Promise.all([
    db.collection("employees").find({}).limit(200).toArray(),
    db.collection("calendar").find({ start: { $gte: since } }).limit(5000).toArray(),
    db.collection("transactions").find({ timestamp: { $gte: since } }).sort({ timestamp: -1 }).limit(limit).toArray(),
    db.collection("receipts").find({ timestamp: { $gte: since } }).limit(5000).toArray(),
    db.collection("feedback").find({}).limit(5000).toArray(),
  ]);
  const docs = new Map<string, Docs>();
  const names = new Map<string, string>();
  for (const raw of emps) {
    const e = EmployeeDoc.safeParse(raw);
    if (!e.success) continue;
    docs.set(e.data.id, { employee: e.data, events: [], charges: [], receipts: [], feedback: [] });
    const name = (raw as { name?: unknown }).name;
    names.set(e.data.id, typeof name === "string" ? name : e.data.id);
  }
  for (const ev of parseAll(EventDoc, events)) docs.get(ev.employeeId)?.events.push(ev);
  for (const r of parseAll(ReceiptDoc, receipts)) docs.get(r.employeeId)?.receipts.push(r);
  for (const f of parseAll(FeedbackDoc, feedback)) docs.get(f.employeeId)?.feedback.push(f);
  const charges = parseAll(TxDoc, txs) as Transaction[];
  for (const t of charges) docs.get(t.employeeId)?.charges.push(t);
  const contexts = new Map([...docs.entries()].map(([id, d]) => [id, buildContext(d)]));
  return { charges, contexts, names, source: "mongodb" };
}

// No MONGODB_URI: the hand-labeled eval set doubles as realistic demo data.
async function loadDemo(): Promise<Loaded> {
  const { default: ds } = await import("../../scripts/eval/dataset.json");
  const contexts = new Map<string, ScoringContext>();
  const names = new Map<string, string>();
  for (const e of ds.employees) {
    names.set(e.id, e.name);
    contexts.set(e.id, {
      office: e.office,
      calendarEvents: e.calendarEvents,
      trips: [],
      receipts: e.receipts,
      feedback: e.feedback.map((f) => ({ ...f, employeeId: e.id })),
      charges: ds.charges.filter((c) => c.employeeId === e.id).map(stripLabel),
    });
  }
  return { charges: ds.charges.map(stripLabel), contexts, names, source: "demo" };
}

function stripLabel(c: { id: string; employeeId: string; merchant: string; category: string; amount: number; timestamp: string; lat: number; lng: number }): Transaction {
  return { id: c.id, employeeId: c.employeeId, merchant: c.merchant, category: c.category, amount: c.amount, timestamp: c.timestamp, lat: c.lat, lng: c.lng, status: "new" };
}
