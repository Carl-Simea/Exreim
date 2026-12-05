// Which client (if any) should be rebilled for a charge.
//
// Contract with agent B (Cognee knowledge graph): write the tag on the decision doc as
//   decisions.billable = { clientId, clientName, projectId?, projectName?, confidence, evidence, source: "cognee" }
// (transactions.billable is read too). Until a tag exists we fall back to the calendar: a charge
// during (or within an hour of) a client event like "Dinner w/ Northwind exec team" is billable
// to Northwind. Manual tags come from POST /api/rebill.
import { z } from "zod";
import type { CalendarEvent, Transaction } from "@/lib/types";
import { deps } from "./deps";

export const BillableTag = z.object({
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  source: z.enum(["cognee", "calendar", "manual"]),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
});
export type BillableTag = z.infer<typeof BillableTag>;

/** below this we don't send a customer an invoice */
export const MIN_REBILL_CONFIDENCE = 0.6;

const HOUR = 60 * 60 * 1000;
const CLIENT_KINDS: CalendarEvent["kind"][] = ["client_dinner", "meeting", "offsite"];

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** "Dinner w/ Northwind exec team" -> "Northwind"; "Lunch with Acme Corp" -> "Acme Corp" */
export function clientFromTitle(title: string): string | null {
  const m = title.match(/\b(?:w\/|with)\s+(.+)$/i);
  if (!m) return null;
  const name = m[1]
    .replace(/\b(exec(utive)?s?|leadership|team|folks|crew|client|people)\b.*$/i, "")
    .replace(/[-:,.(].*$/, "")
    .trim();
  return name.length >= 2 ? name : null;
}

export function tagFromCalendar(tx: Pick<Transaction, "timestamp">, events: CalendarEvent[]): BillableTag | null {
  const t = new Date(tx.timestamp).getTime();
  for (const ev of events) {
    if (!CLIENT_KINDS.includes(ev.kind)) continue;
    const s = new Date(ev.start).getTime();
    const e = new Date(ev.end).getTime();
    if (t < s - HOUR || t > e + HOUR) continue;
    const client = clientFromTitle(ev.title);
    if (!client) continue;
    return {
      clientId: `client_${slug(client)}`,
      clientName: client,
      source: "calendar",
      confidence: ev.kind === "client_dinner" ? 0.85 : 0.7,
      evidence: `during "${ev.title}"`,
    };
  }
  return null;
}

/** Cognee/manual tag if one is stored, else the calendar fallback. Invalid stored tags are ignored. */
export async function resolveBillable(tx: Pick<Transaction, "id" | "employeeId" | "timestamp">): Promise<BillableTag | null> {
  const c = await deps.collections();
  const [decision, txDoc] = await Promise.all([
    c.decisions.findOne({ transactionId: tx.id }),
    c.transactions.findOne({ id: tx.id }),
  ]);
  for (const raw of [(decision as { billable?: unknown } | null)?.billable, (txDoc as { billable?: unknown } | null)?.billable]) {
    if (raw == null) continue;
    const parsed = BillableTag.safeParse(raw);
    if (parsed.success) return parsed.data;
  }
  const events = await c.calendar.find({ employeeId: tx.employeeId }).toArray();
  return tagFromCalendar(tx, events);
}
