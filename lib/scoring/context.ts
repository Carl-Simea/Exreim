// Builds a ScoringContext from agent A's Mongo collections
// (employees, calendar, transactions, receipts, feedback). Used by getScoreBreakdown(tx)
// and by scripts/eval/mongo.ts. Every doc is zod-validated: other agents own these collections.
import { z } from "zod";
import { getDb } from "../sponsors/mongodb";
import { resolveMerchantSync } from "./merchant";
import type { EmailReceipt, Feedback, ScoringContext, Transaction } from "./types";

const EMPTY: ScoringContext = {
  calendarEvents: [],
  trips: [],
  office: { lat: 0, lng: 0, workHours: { start: 9, end: 18 } },
  feedback: [],
};

export const EmployeeDoc = z.object({
  id: z.string(),
  office: z.object({ lat: z.number(), lng: z.number() }),
  workHours: z.object({ start: z.number(), end: z.number(), days: z.array(z.number()).optional() }),
  timezone: z.string().optional(),
  role: z.string().optional(),
});
export const EventDoc = z.object({
  employeeId: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  kind: z.string().optional(),
  location: z.object({ lat: z.number(), lng: z.number(), label: z.string().optional() }).optional(),
});
export const TxDoc = z.object({
  id: z.string(),
  employeeId: z.string(),
  merchant: z.string(),
  category: z.string(),
  amount: z.number(),
  timestamp: z.string(),
  lat: z.number(),
  lng: z.number(),
  status: z.string(),
});
export const ReceiptDoc = z.object({
  employeeId: z.string(),
  merchant: z.string(),
  amount: z.number(),
  timestamp: z.string(),
  shipTo: z.object({ label: z.string().optional(), lat: z.number(), lng: z.number() }).optional(),
  lineItems: z.array(z.object({ name: z.string(), price: z.number().optional(), quantity: z.number().optional() })).optional(),
});
export const FeedbackDoc = z.object({ transactionId: z.string(), employeeId: z.string(), answer: z.string(), createdAt: z.string() });

export type Docs = {
  employee: z.infer<typeof EmployeeDoc>;
  events: z.infer<typeof EventDoc>[];
  charges: Transaction[];
  receipts: z.infer<typeof ReceiptDoc>[];
  feedback: z.infer<typeof FeedbackDoc>[];
};

export function parseAll<T>(schema: z.ZodType<T>, docs: unknown[]): T[] {
  const out: T[] = [];
  for (const d of docs) {
    const p = schema.safeParse(d);
    if (p.success) out.push(p.data);
  }
  return out;
}

/**
 * Pure: docs -> context. With `asOf`, only what was known at that moment:
 * charges that already posted and answers already given (used by the eval).
 */
export function buildContext(d: Docs, asOf?: string): ScoringContext {
  const cutoff = asOf ? new Date(asOf).getTime() : Infinity;
  const txById = new Map(d.charges.map((t) => [t.id, t]));
  const feedback: Feedback[] = [];
  for (const f of d.feedback) {
    if (new Date(f.createdAt).getTime() >= cutoff) continue;
    const tx = txById.get(f.transactionId);
    if (!tx) continue;
    feedback.push({
      merchant: resolveMerchantSync(tx.merchant, tx.category).name,
      answer: f.answer,
      employeeId: d.employee.id,
      timestamp: f.createdAt,
      amount: tx.amount,
    });
  }
  const receipts: EmailReceipt[] = d.receipts.map((r) => ({ merchant: r.merchant, amount: r.amount, timestamp: r.timestamp, shipTo: r.shipTo, items: r.lineItems?.map(({ name, price, quantity }) => ({ name, price, quantity })) }));
  return {
    calendarEvents: d.events.map((e) => ({
      title: e.title,
      start: e.start,
      end: e.end,
      lat: e.location?.lat,
      lng: e.location?.lng,
      location: e.location?.label,
      kind: e.kind,
    })),
    trips: [],
    office: {
      lat: d.employee.office.lat,
      lng: d.employee.office.lng,
      workHours: d.employee.workHours,
      timeZone: d.employee.timezone,
    },
    feedback,
    receipts,
    role: d.employee.role,
    charges: asOf ? d.charges.filter((c) => new Date(c.timestamp).getTime() <= cutoff) : d.charges,
  };
}

export async function loadContext(employeeId: string): Promise<ScoringContext> {
  const db = await getDb();
  if (!db) return EMPTY;
  const [empRaw, events, charges, receipts, answers] = await Promise.all([
    db.collection("employees").findOne({ id: employeeId }),
    db.collection("calendar").find({ employeeId }).limit(500).toArray(),
    db.collection("transactions").find({ employeeId }).sort({ timestamp: -1 }).limit(300).toArray(),
    db.collection("receipts").find({ employeeId }).sort({ timestamp: -1 }).limit(300).toArray(),
    db.collection("feedback").find({ employeeId }).sort({ createdAt: -1 }).limit(300).toArray(),
  ]);
  const emp = EmployeeDoc.safeParse(empRaw);
  if (!emp.success) return EMPTY;
  return buildContext({
    employee: emp.data,
    events: parseAll(EventDoc, events),
    charges: parseAll(TxDoc, charges) as Transaction[],
    receipts: parseAll(ReceiptDoc, receipts),
    feedback: parseAll(FeedbackDoc, answers),
  });
}
