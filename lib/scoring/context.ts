// Builds a ScoringContext straight from agent A's Mongo collections
// (employees, calendar, transactions, feedback) + scoring's own feedback memory.
// Used by getScoreBreakdown(tx) when the dashboard only has the transaction.

import { getScoringDb } from "./mongo";
import { resolveMerchantSync } from "./merchant";
import type { Feedback, ScoringContext, Transaction } from "./types";

const EMPTY: ScoringContext = {
  calendarEvents: [],
  trips: [],
  office: { lat: 0, lng: 0, workHours: { start: 9, end: 18 } },
  feedback: [],
};

export async function loadContext(employeeId: string): Promise<ScoringContext> {
  const db = await getScoringDb();
  if (!db) return EMPTY;

  const [employee, events, charges, answers] = await Promise.all([
    db.collection("employees").findOne({ id: employeeId }),
    db.collection("calendar").find({ employeeId }).toArray(),
    db.collection("transactions").find({ employeeId }).sort({ timestamp: -1 }).limit(300).toArray(),
    db.collection("feedback").find({ employeeId }).sort({ createdAt: -1 }).limit(300).toArray(),
  ]);
  if (!employee) return EMPTY;

  const txById = new Map<string, Transaction>((charges as Transaction[]).map((t) => [t.id, t]));
  // agent A's feedback rows carry transactionId + "work"/"personal"; map them to merchants
  const feedback: Feedback[] = [];
  for (const f of answers as { transactionId: string; answer: string; createdAt: string }[]) {
    const tx = txById.get(f.transactionId);
    if (!tx) continue;
    feedback.push({
      merchant: resolveMerchantSync(tx.merchant, tx.category).name,
      answer: f.answer,
      employeeId,
      timestamp: f.createdAt,
    });
  }

  return {
    calendarEvents: (events as any[]).map((e) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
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
      lat: employee.office.lat,
      lng: employee.office.lng,
      workHours: employee.workHours,
      timeZone: employee.timezone,
    },
    feedback,
    charges: charges as Transaction[],
  };
}
