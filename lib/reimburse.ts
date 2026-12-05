// Reads agent-a's data (the team's source of truth) from the "reimburse" db and maps it
// to this scorer's inputs. agent-a's records are never modified here; the only writes are
// the extra demo records in addDemoRecords() (new ids, inserted only if missing).
import type { Db } from "mongodb";
import { getClient } from "./db";
import type { ScoreContext } from "./score";
import type { CalendarEvent, Category, Charge, ReceiptItem, Trip } from "./types";

// ---- agent-a shapes (from Carl-Simea/Exreim@agent-a lib/types.ts) ----
export type AgentATransaction = {
  id: string;
  employeeId: string;
  merchant: string;
  category: string;
  amount: number;
  timestamp: string; // ISO, UTC
  lat: number;
  lng: number;
  status: string;
};
type AgentAEmployee = {
  id: string;
  companyId: string;
  name: string;
  office: { lat: number; lng: number; city: string };
  workHours: { start: number; end: number; days: number[] };
  timezone: string;
};
type AgentAEvent = {
  id: string;
  employeeId: string;
  title: string;
  kind: "client_dinner" | "travel" | "meeting" | "offsite";
  start: string;
  end: string;
  location: { lat: number; lng: number; label: string };
};

export async function reimburseDb(): Promise<Db | null> {
  const client = await getClient();
  return client ? client.db(process.env.DECISIONS_DB || "reimburse") : null;
}

// ---- time: agent-a stores UTC; the scorer reads local wall-clock time from the string ----
/** Charges west of ~82.5°W are on Central time; everything else uses the employee's zone. */
function zoneFor(lng: number, employeeZone: string) {
  return lng < -82.5 ? "America/Chicago" : employeeZone || "America/New_York";
}

/** "2026-11-19T17:00:00.000Z" + "America/Chicago" -> "2026-11-19T11:00:00-06:00" */
export function toLocalIso(utcIso: string, timeZone: string): string {
  const d = new Date(utcIso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  const local = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const offsetMin = Math.round((Date.parse(local + "Z") - d.getTime()) / 60_000);
  const sign = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

// ---- category: agent-a's feed already has one; map it to ours ----
const CATEGORY_MAP: Record<string, Category> = {
  hotel: "hotel",
  lodging: "hotel",
  office_supplies: "office_supplies",
  travel: "travel",
  airline: "travel",
  rideshare: "transport",
  transport: "transport",
  taxi: "transport",
  software: "software",
  restaurant: "restaurant",
  coffee: "coffee",
  groceries: "groceries",
  subscription: "streaming",
  streaming: "streaming",
  entertainment: "entertainment",
};
export const feedCategory = (c: string): Category | undefined => CATEGORY_MAP[c?.toLowerCase()];

// ---- loading ----
export type ReimburseData = {
  transactions: AgentATransaction[];
  charges: Map<string, Charge>; // by transaction id, timestamps converted to local
  contexts: Map<string, ScoreContext>; // by employee id
};

export async function loadReimburse(db: Db): Promise<ReimburseData> {
  const [transactions, employees, events, receiptDocs] = await Promise.all([
    db.collection<AgentATransaction>("transactions").find({}, { projection: { _id: 0 } }).toArray(),
    db.collection<AgentAEmployee>("employees").find({}, { projection: { _id: 0 } }).toArray(),
    db.collection<AgentAEvent>("calendar").find({}, { projection: { _id: 0 } }).toArray(),
    db.collection<{ transactionId: string; items: ReceiptItem[] }>("receipt_items").find({}).toArray(),
  ]);
  const receipts = new Map(receiptDocs.map((r) => [r.transactionId, r.items]));
  const empById = new Map(employees.map((e) => [e.id, e]));

  const charges = new Map<string, Charge>();
  for (const t of transactions) {
    const emp = empById.get(t.employeeId);
    const items = receipts.get(t.id);
    charges.set(t.id, {
      id: t.id,
      employeeId: t.employeeId,
      merchantRaw: t.merchant,
      amount: t.amount,
      timestamp: toLocalIso(t.timestamp, zoneFor(t.lng, emp?.timezone ?? "")),
      lat: t.lat,
      lng: t.lng,
      ...(items ? { receipt: { items } } : {}),
    });
  }

  const contexts = new Map<string, ScoreContext>();
  for (const emp of employees) {
    const mine = events.filter((e) => e.employeeId === emp.id);
    // "travel" events become trips below; as calendar events they'd count the trip twice.
    const calendar: CalendarEvent[] = mine.filter((e) => e.kind !== "travel").map((e) => {
      const zone = zoneFor(e.location?.lng ?? 0, emp.timezone);
      return {
        id: e.id,
        employeeId: e.employeeId,
        // kind is appended so "client_dinner"/"offsite" count as work events even with terse titles
        title: `${e.title} (${e.kind.replace("_", " ")})`,
        start: toLocalIso(e.start, zone),
        end: toLocalIso(e.end, zone),
        location: e.location?.label,
      };
    });
    // agent-a has no trips collection: a "travel" calendar event is the trip.
    const trips: Trip[] = mine
      .filter((e) => e.kind === "travel")
      .map((e) => {
        const zone = zoneFor(e.location.lng, emp.timezone);
        return {
          id: e.id,
          employeeId: e.employeeId,
          city: e.location.label,
          lat: e.location.lat,
          lng: e.location.lng,
          startDate: toLocalIso(e.start, zone).slice(0, 10),
          endDate: toLocalIso(e.end, zone).slice(0, 10),
          purpose: e.title,
        };
      });
    contexts.set(emp.id, {
      company: {
        id: emp.companyId,
        name: emp.companyId,
        office: { ...emp.office, address: emp.office.city },
        workHours: { start: emp.workHours.start, end: emp.workHours.end },
      },
      events: calendar,
      trips,
      history: [...charges.values()].filter((c) => c.employeeId === emp.id),
    });
  }
  return { transactions, charges, contexts };
}

// ---- the 2 demo cases agent-a's seed doesn't have ----
export const DEMO_TXN = { dinner: "txn_demo_dinner", unknown: "txn_demo_youcom" } as const;

/** Upserts the extra demo records. Only touches these demo ids, never agent-a's own records. */
export async function addDemoRecords(db: Db) {
  const upsertDemo = async (col: string, key: Record<string, string>, doc: object) => {
    await db.collection(col).updateOne(key, { $set: doc, $setOnInsert: key }, { upsert: true });
  };
  // $54 dinner with 2 beers during a calendar "client dinner": the main UNSURE case.
  // Wed Dec 2, 7:40 PM New York, near the office (agent-a has no client dinner that day).
  await upsertDemo("transactions", { id: DEMO_TXN.dinner }, {
    employeeId: "emp_maya",
    merchant: "Joe's Tavern",
    category: "restaurant",
    amount: 54.0,
    timestamp: "2026-12-03T00:40:00.000Z",
    lat: 40.7559,
    lng: -73.9866,
    status: "new",
  });
  await upsertDemo("calendar", { id: "evt_demo_dinner" }, {
    employeeId: "emp_maya",
    title: "Client dinner – Brightline",
    kind: "client_dinner",
    start: "2026-12-03T00:00:00.000Z",
    end: "2026-12-03T02:00:00.000Z",
    location: { lat: 40.7559, lng: -73.9866, label: "Joe's Tavern, Midtown" },
  });
  await upsertDemo("receipt_items", { transactionId: DEMO_TXN.dinner }, {
    items: [
      { name: "Steak frites", amount: 24.0 },
      { name: "Grilled salmon", amount: 16.0 },
      { name: "Draft beer", amount: 7.0, alcohol: true },
      { name: "Draft beer", amount: 7.0, alcohol: true },
    ],
  });
  // Card descriptor the keyword map can't read, category unknown: only You.com can name it.
  // Sat Nov 28, 8:10 PM New York, near Maya's home.
  await upsertDemo("transactions", { id: DEMO_TXN.unknown }, {
    employeeId: "emp_maya",
    merchant: "TST* BLUE RIBBON 0093",
    category: "other",
    amount: 86.4,
    timestamp: "2026-11-29T01:10:00.000Z",
    lat: 40.7265,
    lng: -73.9815,
    status: "new",
  });
}
