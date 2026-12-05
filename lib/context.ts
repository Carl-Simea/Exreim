// Scoring context for one employee. Delegates to agent B's buildContext (lib/scoring/context.ts),
// the same builder its eval was tuned on, so the live app scores exactly like the reported accuracy.
import type { Collections } from "./db";
import type { Employee } from "./types";
import type { ScoringContext } from "./scoring";
import { buildContext, EmployeeDoc, EventDoc, FeedbackDoc, parseAll, ReceiptDoc, type Docs } from "./scoring/context";
import { unsealHistory } from "./sponsors/oasis";

export { buildContext, type Docs };

export async function buildScoringContext(c: Collections, employee: Employee): Promise<ScoringContext> {
  const id = employee.id;
  const [events, stored, receipts, feedback, sealed] = await Promise.all([
    c.calendar.find({ employeeId: id }, { projection: { _id: 0 } }).limit(500).toArray(),
    c.transactions.find({ employeeId: id }, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(300).toArray(),
    c.receipts.find({ employeeId: id }, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(300).toArray(),
    c.feedback.find({ employeeId: id }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(300).toArray(),
    c.decisions.find({ employeeId: id, private: true }, { projection: { transactionId: 1, sealed: 1 } }).sort({ createdAt: -1 }).limit(300).toArray(),
  ]);
  // Oasis-sealed personal history: opened in memory for this one scoring call, never written back
  const charges = unsealHistory(id, stored, sealed);
  return buildContext({
    employee: EmployeeDoc.parse(employee),
    events: parseAll(EventDoc, events),
    charges,
    receipts: parseAll(ReceiptDoc, receipts),
    feedback: parseAll(FeedbackDoc, feedback),
  });
}
