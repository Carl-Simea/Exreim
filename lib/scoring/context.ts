// Builds a ScoringContext straight from agent A's Mongo collections
// (employees, calendar, transactions, feedback) for getScoreBreakdown(tx).
import { z } from "zod";
import { getDb } from "../sponsors/mongodb";
import { resolveMerchantSync } from "./merchant";
import type { Feedback, ScoringContext, Transaction } from "./types";

const EMPTY: ScoringContext = {
  calendarEvents: [],
  trips: [],
  office: { lat: 0, lng: 0, workHours: { start: 9, end: 18 } },
  feedback: [],
};

// validate what comes out of the db: other agents own these collections
const EmployeeDoc = z.object({
  id: z.string(),
  office: z.object({ lat: z.number(), lng: z.number() }),
  workHours: z.object({ start: z.number(), end: z.number(), days: z.array(z.number()).optional() }),
  timezone: z.string().optional(),
});
const EventDoc = z.object({
  title: z.string(),
  start: z.string(),
  end: z.string(),
  kind: z.string().optional(),
  location: z.object({ lat: z.number(), lng: z.number(), label: z.string().optional() }).optional(),
});
const TxDoc = z.object({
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
const FeedbackDoc = z.object({ transactionId: z.string(), answer: z.string(), createdAt: z.string() });

function parseAll<T>(schema: z.ZodType<T>, docs: unknown[]): T[] {
  const out: T[] = [];
  for (const d of docs) {
    const p = schema.safeParse(d);
    if (p.success) out.push(p.data);
  }
  return out;
}

export async function loadContext(employeeId: string): Promise<ScoringContext> {
  const db = await getDb();
  if (!db) return EMPTY;

  const [empRaw, eventsRaw, chargesRaw, answersRaw] = await Promise.all([
    db.collection("employees").findOne({ id: employeeId }),
    db.collection("calendar").find({ employeeId }).limit(500).toArray(),
    db.collection("transactions").find({ employeeId }).sort({ timestamp: -1 }).limit(300).toArray(),
    db.collection("feedback").find({ employeeId }).sort({ createdAt: -1 }).limit(300).toArray(),
  ]);
  const emp = EmployeeDoc.safeParse(empRaw);
  if (!emp.success) return EMPTY;

  const charges = parseAll(TxDoc, chargesRaw) as Transaction[];
  const txById = new Map(charges.map((t) => [t.id, t]));
  const feedback: Feedback[] = [];
  for (const f of parseAll(FeedbackDoc, answersRaw)) {
    const tx = txById.get(f.transactionId);
    if (!tx) continue;
    feedback.push({
      merchant: resolveMerchantSync(tx.merchant, tx.category).name,
      answer: f.answer,
      employeeId,
      timestamp: f.createdAt,
      amount: tx.amount,
    });
  }

  return {
    calendarEvents: parseAll(EventDoc, eventsRaw).map((e) => ({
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
      lat: emp.data.office.lat,
      lng: emp.data.office.lng,
      workHours: emp.data.workHours,
      timeZone: emp.data.timezone,
    },
    feedback,
    charges,
  };
}
