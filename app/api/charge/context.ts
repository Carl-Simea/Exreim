// Builds agent B's ScoringContext from agent A's collections.
import type { Collections } from "@/lib/db";
import type { Employee } from "@/lib/types";
import type { ScoringContext } from "@/lib/scoring";

export async function buildScoringContext(c: Collections, employee: Employee): Promise<ScoringContext> {
  const [events, feedback] = await Promise.all([
    c.calendar.find({ employeeId: employee.id }).toArray(),
    c.feedback.find({ employeeId: employee.id }).sort({ createdAt: -1 }).limit(200).toArray(),
  ]);

  // feedback rows only carry transactionId; scoring wants the merchant
  const txIds = feedback.map((f) => f.transactionId);
  const txs = txIds.length ? await c.transactions.find({ id: { $in: txIds } }).toArray() : [];
  const merchantById = new Map(txs.map((t) => [t.id, t.merchant]));

  return {
    calendarEvents: events.map((e) => ({
      title: e.title,
      start: e.start,
      end: e.end,
      lat: e.location?.lat,
      lng: e.location?.lng,
    })),
    trips: events
      .filter((e) => e.kind === "travel")
      .map((e) => ({
        start: e.start,
        end: e.end,
        city: e.location?.label,
        lat: e.location?.lat,
        lng: e.location?.lng,
      })),
    office: {
      lat: employee.office.lat,
      lng: employee.office.lng,
      workHours: employee.workHours,
      timeZone: employee.timezone,
    },
    feedback: feedback
      .filter((f) => merchantById.has(f.transactionId))
      .map((f) => ({ merchant: merchantById.get(f.transactionId)!, answer: f.answer })),
  };
}
