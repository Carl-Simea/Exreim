// Builds the scoring context (lib/scoring) for one employee from our collections.
import type { Collections } from "./db";
import type { CalendarEvent, EmailReceipt, Employee } from "./types";
import type { ScoringContext } from "./scoring";

/** Pure version: used by the seed to score history in memory. */
export function toScoringContext(
  employee: Employee,
  events: CalendarEvent[],
  feedback: { merchant: string; answer: string }[],
  receipts: EmailReceipt[],
): ScoringContext {
  return {
    // travel blocks count as calendar too: a charge in Chicago during "Chicago: onsite" is on-calendar
    calendarEvents: events.map((e) => ({ title: e.title, start: e.start, end: e.end, lat: e.location?.lat, lng: e.location?.lng })),
    trips: events
      .filter((e) => e.kind === "travel")
      .map((e) => ({ start: e.start, end: e.end, city: e.location?.label, lat: e.location?.lat, lng: e.location?.lng })),
    office: {
      lat: employee.office.lat,
      lng: employee.office.lng,
      workHours: employee.workHours,
      timeZone: employee.timezone,
    },
    feedback,
    receipts: receipts.map((r) => ({ merchant: r.merchant, amount: r.amount, timestamp: r.timestamp })),
  };
}

export async function buildScoringContext(c: Collections, employee: Employee): Promise<ScoringContext> {
  const [events, feedback, receipts] = await Promise.all([
    c.calendar.find({ employeeId: employee.id }).toArray(),
    c.feedback.find({ employeeId: employee.id }).sort({ createdAt: -1 }).limit(200).toArray(),
    c.receipts.find({ employeeId: employee.id }).toArray(),
  ]);

  // feedback rows only carry transactionId; scoring wants the merchant
  const txIds = feedback.map((f) => f.transactionId);
  const txs = txIds.length ? await c.transactions.find({ id: { $in: txIds } }).toArray() : [];
  const merchantById = new Map(txs.map((t) => [t.id, t.merchant]));

  return toScoringContext(
    employee,
    events,
    feedback
      .filter((f) => merchantById.has(f.transactionId))
      .map((f) => ({ merchant: merchantById.get(f.transactionId)!, answer: f.answer })),
    receipts,
  );
}
