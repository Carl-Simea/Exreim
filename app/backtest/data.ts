/**
 * Loads the last 60 days of charges for the backtest. Server-only.
 * MongoDB first (agent A's `transactions`, `employees`, `decisions`); the deterministic
 * sample when Mongo isn't configured or is empty. Cached for 60s per instance.
 */
import { z } from "zod";
import type { EmployeeInfo, LedgerTx } from "@/lib/policy/ledger";
import { employeeInfo, sampleData, simulateItems } from "@/lib/policy/sample-data";
import { LineItem } from "@/lib/policy/types";

export const WINDOW_DAYS = 60;

export type BacktestData = {
  source: "mongodb" | "sample";
  charges: LedgerTx[];
  /** work/personal per charge: ground truth if the dataset has it, else the scoring agent's tier */
  labels: Record<string, "work" | "personal" | "unsure">;
  labelSource: "ground truth" | "scoring" | "none";
  employees: Record<string, { name: string; info: EmployeeInfo }>;
  items: Record<string, LineItem[]>;
  receipts: { real: number; simulated: number };
  loadedAt: string;
  note?: string;
};

const TxDoc = z
  .object({
    id: z.string(),
    employeeId: z.string(),
    merchant: z.string(),
    category: z.string().default(""),
    amount: z.coerce.number(),
    timestamp: z.string(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    label: z.enum(["work", "personal"]).optional(),
    truth: z.enum(["work", "personal"]).optional(),
    groundTruth: z.enum(["work", "personal"]).optional(),
    isWork: z.boolean().optional(),
    lineItems: z.array(LineItem).optional(),
    items: z.array(LineItem).optional(),
    receipt: z.object({ items: z.array(LineItem).optional() }).loose().optional(),
  })
  .loose();

const EmpDoc = z.object({ id: z.string(), name: z.string().default("Employee"), office: z.object({ city: z.string().optional() }).loose().optional(), timezone: z.string().optional() }).loose();
const DecisionDoc = z.object({ transactionId: z.string(), tier: z.enum(["work", "unsure", "personal"]) }).loose();

const cache = globalThis as unknown as { __backtestData?: { at: number; data: BacktestData } };

export async function loadBacktestData(): Promise<BacktestData> {
  const hit = cache.__backtestData;
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  let data: BacktestData | null = null;
  let note: string | undefined;
  if (process.env.MONGODB_URI) {
    try {
      data = await fromMongo();
      if (!data) note = "MongoDB has no charges in the last 60 days yet, showing sample data";
    } catch (e) {
      console.error("[backtest] mongo load failed, using sample data", e);
      note = "Couldn't reach MongoDB, showing sample data";
    }
  }
  data ??= fromSample(note);
  cache.__backtestData = { at: Date.now(), data };
  return data;
}

async function fromMongo(): Promise<BacktestData | null> {
  const { collections } = await import("@/lib/db");
  const c = await collections();
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const [txDocs, empDocs] = await Promise.all([
    c.transactions.find({ timestamp: { $gte: since } }).sort({ timestamp: 1 }).limit(20_000).toArray(),
    c.employees.find({}).limit(1000).toArray(),
  ]);
  const txs = txDocs.map((d) => TxDoc.safeParse(d)).flatMap((r) => (r.success ? [r.data] : []));
  if (txs.length === 0) return null;

  const decisions = await c.decisions.find({ transactionId: { $in: txs.map((t) => t.id) } }, { projection: { transactionId: 1, tier: 1 } }).toArray();
  const tierById = new Map(decisions.map((d) => DecisionDoc.safeParse(d)).flatMap((r) => (r.success ? [[r.data.transactionId, r.data.tier] as const] : [])));

  const employees: BacktestData["employees"] = {};
  for (const d of empDocs) {
    const e = EmpDoc.safeParse(d);
    if (e.success) employees[e.data.id] = { name: e.data.name, info: employeeInfo({ id: e.data.id, office: e.data.office, timezone: e.data.timezone }) };
  }

  const labels: BacktestData["labels"] = {};
  const items: BacktestData["items"] = {};
  let truthCount = 0;
  let real = 0;
  let simulated = 0;
  const charges: LedgerTx[] = txs.map((t) => {
    const truth = t.label ?? t.truth ?? t.groundTruth ?? (t.isWork == null ? undefined : t.isWork ? "work" : "personal");
    if (truth) {
      labels[t.id] = truth;
      truthCount++;
    } else {
      const tier = tierById.get(t.id);
      if (tier) labels[t.id] = tier;
    }
    const li = t.lineItems ?? t.items ?? t.receipt?.items;
    if (li?.length) {
      items[t.id] = li;
      real++;
    } else {
      const sim = simulateItems(t);
      if (sim) {
        items[t.id] = sim;
        simulated++;
      }
    }
    return { id: t.id, employeeId: t.employeeId, merchant: t.merchant, category: t.category, amount: t.amount, timestamp: t.timestamp, lat: t.lat, lng: t.lng };
  });
  for (const t of charges) employees[t.employeeId] ??= { name: t.employeeId, info: { homeCity: "nyc", timezone: "America/New_York" } };

  return {
    source: "mongodb",
    charges,
    labels,
    labelSource: truthCount > 0 ? "ground truth" : Object.keys(labels).length ? "scoring" : "none",
    employees,
    items,
    receipts: { real, simulated },
    loadedAt: new Date().toISOString(),
  };
}

function fromSample(note?: string): BacktestData {
  const s = sampleData(WINDOW_DAYS);
  return {
    source: "sample",
    charges: s.charges.map((c) => ({ id: c.id, employeeId: c.employeeId, merchant: c.merchant, category: c.category, amount: c.amount, timestamp: c.timestamp, lat: c.lat, lng: c.lng })),
    labels: Object.fromEntries(s.charges.map((c) => [c.id, c.label])),
    labelSource: "ground truth",
    employees: Object.fromEntries(s.employees.map((e) => [e.id, { name: e.name, info: employeeInfo(e) }])),
    items: s.items,
    receipts: { real: 0, simulated: Object.keys(s.items).length },
    loadedAt: new Date().toISOString(),
    note,
  };
}
