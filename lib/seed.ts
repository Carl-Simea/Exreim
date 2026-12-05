/**
 * Demo data: 1 company, 3 employees, 60 days of charges (ending yesterday), calendar events,
 * email receipts, and the agent's history on those charges (scored with lib/scoring,
 * "unsure" ones answered Y/N by the employee, work ones paid).
 *
 * Today starts empty so "paid back today" and the stat cards only count live activity.
 * Deterministic (seeded RNG) apart from being anchored to the current date.
 *
 * Used by `npm run seed` (scripts/seed.ts) and the dashboard's "demo reset" button.
 */
import type { Db } from "mongodb";
import type {
  CalendarEvent,
  Company,
  Decision,
  EmailReceipt,
  Employee,
  Feedback,
  Transaction,
} from "./types";
import { scoreTransaction } from "./scoring";
import { buildContext } from "./context";
import { checkPolicy } from "./policy/check";
import { DEFAULT_RULES } from "./policy/defaults";
import { resetTimeSeries } from "./sponsors/mongodb-live";
import { PRIVATE_REASON, redactTransaction, sealLocally } from "./sponsors/oasis";
import { NY, CHI, zoned, todayNY } from "./time";

export { NY, CHI, zoned, todayNY };

// ---------- places ----------

export const OFFICE = { lat: 40.7549, lng: -73.984, city: "New York, NY" }; // Midtown
export const CHICAGO_HOTEL = { lat: 41.8723, lng: -87.6243 };
export const CHICAGO_CLIENT = { lat: 41.8789, lng: -87.6359 }; // West Loop
const ORD = { lat: 41.9742, lng: -87.9073 };
const LGA = { lat: 40.7769, lng: -73.874 };

const restaurantsNearOffice = ["Keens Steakhouse", "The Smith Midtown", "Le Bernardin", "Gallaghers Steakhouse", "Marea"];
const lunchSpots = ["Sweetgreen", "Chipotle", "Pret A Manger", "Joe & The Juice", "Dig"];
const neighborhoodSpots = ["Joe's Pizza", "Sushi Nakazawa", "Bayside Grill", "Lucali", "Via Carota"];
const clientNames = ["Northwind", "Globex", "Initech", "Umbrella Health", "Stark Logistics"];

// ---------- people ----------

export const COMPANY: Company = { id: "co_acme", name: "Acme Analytics" };

export const EMPLOYEES: Employee[] = [
  {
    id: "emp_maya",
    companyId: COMPANY.id,
    name: "Maya Chen",
    phone: "+15555550101",
    office: OFFICE,
    home: { lat: 40.7265, lng: -73.9815 }, // East Village
    workHours: { start: 9, end: 18, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
  {
    id: "emp_jordan",
    companyId: COMPANY.id,
    name: "Jordan Ellis",
    phone: "+15555550102",
    office: OFFICE,
    home: { lat: 40.6782, lng: -73.9442 }, // Crown Heights
    workHours: { start: 8, end: 17, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
  {
    id: "emp_priya",
    companyId: COMPANY.id,
    name: "Priya Raman",
    phone: "+15555550103",
    office: OFFICE,
    home: { lat: 40.7831, lng: -73.9712 }, // Upper West Side
    workHours: { start: 10, end: 19, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
];

// ---------- helpers ----------

export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 86_400_000;
const DAYS = 60;

export type SeedData = {
  company: Company;
  employees: Employee[];
  transactions: Transaction[];
  calendar: CalendarEvent[];
  receipts: EmailReceipt[];
  decisions: Decision[];
  feedback: Feedback[];
  tripDays: string[];
};

export function buildSeedData(now = new Date()): SeedData {
  const rand = mulberry32(42);
  const between = (min: number, max: number) => min + rand() * (max - min);
  const int = (min: number, max: number) => Math.floor(between(min, max + 1));
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const money = (min: number, max: number) => Math.round(between(min, max) * 100) / 100;
  // ~0.005 deg is roughly 500m: keeps charges near, not on top of, an anchor point
  const jitter = (p: { lat: number; lng: number }, d = 0.005) => ({
    lat: +(p.lat + between(-d, d)).toFixed(6),
    lng: +(p.lng + between(-d, d)).toFixed(6),
  });

  const today = todayNY(now);
  const dayAt = (daysAgo: number) => new Date(today.getTime() - daysAgo * DAY_MS);

  // Maya's Chicago trip: the Tue-Thu of the week ~2 weeks ago.
  const tripTue = (() => {
    const d = dayAt(14);
    while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1);
    return d;
  })();
  const tripDays = [0, 1, 2].map((i) => new Date(tripTue.getTime() + i * DAY_MS));
  const onTrip = (empId: string, day: Date) =>
    empId === "emp_maya" && tripDays.some((t) => t.getTime() === day.getTime());

  const transactions: Transaction[] = [];
  const truth = new Map<Transaction, "work" | "personal">();
  const calendar: CalendarEvent[] = [];
  let evtSeq = 0;

  function charge(
    emp: Employee,
    day: Date,
    hour: number,
    minute: number,
    merchant: string,
    category: string,
    amount: number,
    where: { lat: number; lng: number },
    opts: { tz?: string; work?: boolean } = {},
  ) {
    const ts = zoned(day, hour, minute, opts.tz ?? emp.timezone);
    if (ts.getTime() >= zoned(today, 0, 0, NY).getTime()) return; // keep today empty
    const tx: Transaction = {
      id: "",
      employeeId: emp.id,
      merchant,
      category,
      amount,
      timestamp: ts.toISOString(),
      ...jitter(where, 0.002),
      status: "new",
    };
    transactions.push(tx);
    truth.set(tx, opts.work ? "work" : "personal");
  }

  function event(
    emp: Employee,
    title: string,
    kind: CalendarEvent["kind"],
    start: Date,
    end: Date,
    location: CalendarEvent["location"],
  ) {
    calendar.push({
      id: `evt_${String(++evtSeq).padStart(3, "0")}`,
      employeeId: emp.id,
      title,
      kind,
      start: start.toISOString(),
      end: end.toISOString(),
      location,
    });
  }

  for (const emp of EMPLOYEES) {
    const isMaya = emp.id === "emp_maya";

    for (let ago = DAYS; ago >= 1; ago--) {
      const day = dayAt(ago);
      const dow = day.getUTCDay();
      const workday = emp.workHours.days.includes(dow);

      if (onTrip(emp.id, day)) continue; // trip handled below

      if (workday) {
        // Morning ride to office some days (commute: personal)
        if (chance(0.25)) {
          charge(emp, day, emp.workHours.start - 1, int(0, 50), "Uber", "rideshare", money(14, 38), emp.home);
        }
        // Solo lunch near office (personal)
        if (chance(0.55)) {
          charge(emp, day, 12, int(5, 55), pick(lunchSpots), "restaurant", money(11, 19), jitter(OFFICE));
        }
        // Office supplies
        if (chance(0.06)) {
          charge(emp, day, int(10, 16), int(0, 59), "Staples", "office_supplies", money(18, 140), jitter(OFFICE, 0.003), { work: true });
        }
        // Corner Pharmacy near office mid-day: genuinely ambiguous
        if (chance(0.05)) {
          charge(emp, day, int(11, 16), int(0, 59), "Corner Pharmacy", "pharmacy", money(6, 42), jitter(OFFICE, 0.003));
        }
        // Client dinner w/ matching calendar event (sales-y people do more)
        if (chance(isMaya ? 0.12 : 0.05)) {
          const client = pick(clientNames);
          const spot = pick(restaurantsNearOffice);
          const loc = jitter(OFFICE, 0.006);
          event(emp, `Dinner w/ ${client}`, "client_dinner", zoned(day, 19, 0, NY), zoned(day, 21, 0, NY), { ...loc, label: spot });
          charge(emp, day, 21, int(0, 25), spot, "restaurant", money(140, 420), loc, { work: true });
          if (chance(0.7)) {
            charge(emp, day, 21, int(30, 59), "Uber", "rideshare", money(18, 46), loc, { work: true });
          }
        } else if (chance(0.06)) {
          // Late uber home after working late (company covers it)
          charge(emp, day, int(21, 23), int(0, 59), "Uber", "rideshare", money(16, 40), jitter(OFFICE), { work: true });
        }
        // Internal meetings (calendar noise, no charge)
        if (chance(0.3)) {
          const h = int(emp.workHours.start + 1, emp.workHours.end - 2);
          event(emp, pick(["1:1", "Pipeline review", "Team standup", "Quarterly planning"]), "meeting",
            zoned(day, h, 0, NY), zoned(day, h, 45, NY), { ...OFFICE, label: "Office" });
        }
      }

      // Personal-life charges near home
      if (!workday || chance(0.15)) {
        if (chance(workday ? 0.4 : 0.6)) {
          charge(emp, day, int(10, 19), int(0, 59), pick(["Whole Foods Market", "Trader Joe's", "Key Food"]), "groceries", money(24, 160), emp.home);
        }
      }
      if (!workday && chance(0.45)) {
        const spot = pick(neighborhoodSpots);
        charge(emp, day, int(18, 21), int(0, 59), spot, "restaurant", money(38, 190), jitter(emp.home, 0.01));
        if (chance(0.4)) {
          charge(emp, day, int(22, 23), int(0, 59), "Uber", "rideshare", money(12, 35), jitter(emp.home, 0.02));
        }
      }
      if (chance(workday ? 0.03 : 0.12)) {
        charge(emp, day, int(9, 20), int(0, 59), "Corner Pharmacy", "pharmacy", money(5, 55), jitter(emp.home, 0.004));
      }
      // Netflix bills on the 3rd
      if (day.getUTCDate() === 3) {
        charge(emp, day, 4, 12, "Netflix", "subscription", 15.49, emp.home);
      }
    }
  }

  // ---------- Maya's Chicago trip (Tue-Thu) ----------
  {
    const maya = EMPLOYEES[0];
    const [tue, wed, thu] = tripDays;
    const w = { work: true };
    const chi = { tz: CHI, work: true };
    event(maya, "Chicago: Northwind onsite", "travel", zoned(tue, 5, 0, NY), zoned(thu, 23, 0, NY), {
      ...CHICAGO_CLIENT,
      label: "Chicago",
    });
    event(maya, "Dinner w/ Northwind exec team", "client_dinner", zoned(wed, 19, 0, CHI), zoned(wed, 21, 30, CHI), {
      ...CHICAGO_CLIENT,
      label: "RPM Steak",
    });

    charge(maya, tue, 5, 40, "Uber", "rideshare", 42.18, maya.home, w); // to LGA
    charge(maya, tue, 6, 15, "Hudson News", "convenience", 8.47, LGA, w);
    charge(maya, tue, 9, 5, "Uber", "rideshare", 58.6, ORD, chi);
    charge(maya, tue, 12, 40, "Portillo's", "restaurant", 17.25, CHICAGO_CLIENT, chi);
    charge(maya, tue, 19, 50, "Au Cheval", "restaurant", 46.8, CHICAGO_HOTEL, chi);

    charge(maya, wed, 7, 30, "Starbucks", "coffee", 7.95, CHICAGO_HOTEL, chi);
    charge(maya, wed, 8, 20, "Uber", "rideshare", 14.3, CHICAGO_HOTEL, chi);
    charge(maya, wed, 12, 15, "Sweetgreen", "restaurant", 16.4, CHICAGO_CLIENT, chi);
    charge(maya, wed, 21, 40, "RPM Steak", "restaurant", 612.5, CHICAGO_CLIENT, chi);
    charge(maya, wed, 22, 5, "Uber", "rideshare", 12.9, CHICAGO_CLIENT, chi);
    charge(maya, wed, 15, 10, "Corner Pharmacy", "pharmacy", 23.67, CHICAGO_HOTEL, { tz: CHI }); // personal

    charge(maya, thu, 7, 45, "Starbucks", "coffee", 6.75, CHICAGO_HOTEL, chi);
    charge(maya, thu, 11, 0, "Hilton Chicago", "hotel", 687.42, CHICAGO_HOTEL, chi);
    charge(maya, thu, 13, 5, "Girl & The Goat", "restaurant", 38.9, CHICAGO_CLIENT, chi);
    charge(maya, thu, 15, 30, "Uber", "rideshare", 61.2, CHICAGO_CLIENT, chi); // to ORD
    charge(maya, thu, 21, 10, "Uber", "rideshare", 39.55, LGA, w); // LGA home
  }

  transactions.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  transactions.forEach((t, i) => (t.id = `txn_${String(i + 1).padStart(4, "0")}`));

  // Email receipts: most real work spend has one; ride/grocery apps email receipts for personal too.
  const receipts: EmailReceipt[] = [];
  for (const t of transactions) {
    const isWork = truth.get(t) === "work";
    const emails = isWork ? chance(0.85) : /uber|whole foods/i.test(t.merchant) && chance(0.3);
    if (emails) {
      receipts.push({
        employeeId: t.employeeId,
        merchant: t.merchant,
        amount: t.amount,
        timestamp: new Date(new Date(t.timestamp).getTime() + int(1, 20) * 60_000).toISOString(),
        subject: `Your receipt from ${t.merchant}`,
      });
    }
  }

  // ---------- the agent's history ----------
  // Score each charge in order with what was known at the time, so later charges benefit
  // from earlier Y/N answers.
  const decisions: Decision[] = [];
  const feedback: Feedback[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();

  for (const emp of EMPLOYEES) {
    const events = calendar.filter((e) => e.employeeId === emp.id);
    const rcpts = receipts.filter((r) => r.employeeId === emp.id);
    const charges = transactions.filter((t) => t.employeeId === emp.id);
    const answered: Feedback[] = [];

    for (const tx of charges) {
      // same builder the live app and agent B's eval use; asOf = only what was known then
      const ctx = buildContext({ employee: emp, events, charges, receipts: rcpts, feedback: answered }, tx.timestamp);
      const s = scoreTransaction(tx, ctx);
      const t0 = new Date(tx.timestamp).getTime();
      const createdAt = t0 + int(1, 4) * 1000;
      const d: Decision = {
        transactionId: tx.id,
        employeeId: emp.id,
        tier: s.tier,
        score: s.score,
        reason: s.reason,
        signals: s.signals,
        createdAt: iso(createdAt),
        source: "seed",
      };
      decisions.push(d);

      let payAt: number | null = null;
      if (s.tier === "work") {
        payAt = createdAt + int(2, 9) * 1000;
      } else if (s.tier === "unsure") {
        const answer = truth.get(tx)!;
        const answeredAt = createdAt + int(2, 55) * 60_000;
        const fb: Feedback = { transactionId: tx.id, employeeId: emp.id, answer, channel: "sms", createdAt: iso(answeredAt) };
        feedback.push(fb);
        answered.push(fb);
        if (answer === "work") payAt = answeredAt + int(2, 6) * 1000;
      }

      if (payAt == null) {
        tx.status = "personal";
        continue;
      }
      const approved = checkPolicy(tx, [], DEFAULT_RULES).approvedAmount;
      if (approved <= 0) {
        tx.status = "rejected";
        continue;
      }
      // $100+ waited for a manager
      if (approved >= 100) payAt += int(2, 20) * 3600_000;
      tx.status = "paid";
      d.paidAt = iso(Math.min(payAt, today.getTime() - 60_000));
      d.amountPaid = approved;
    }
  }

  return {
    company: COMPANY,
    employees: EMPLOYEES,
    transactions,
    calendar,
    receipts,
    decisions,
    feedback,
    tripDays: tripDays.map((d) => d.toISOString().slice(0, 10)),
  };
}

export const SEEDED_COLLECTIONS = [
  "companies",
  "employees",
  "transactions",
  "calendar",
  "receipts",
  "policy",
  "decisions",
  "feedback",
  "payouts",
  "messages",
  "receipt_requests",
  "monk_exports",
  "rate_limits",
  "timings",
] as const;

/** Wipe every app collection and write fresh demo data. */
export async function seedDatabase(db: Db, now = new Date()) {
  const data = buildSeedData(now);
  await Promise.all(SEEDED_COLLECTIONS.map((n) => db.collection(n).deleteMany({})));

  const copy = <T extends object>(xs: T[]) => xs.map((x) => ({ ...x }));
  await db.collection("companies").insertOne({ ...data.company });
  await db.collection("employees").insertMany(copy(data.employees));
  // Oasis: personal charges nobody was asked about are sealed, same as live ones (answered ones
  // stay in the clear: the employee told us themselves)
  const answered = new Set(data.feedback.map((f) => f.transactionId));
  const txIndex = new Map(data.transactions.map((t, i) => [t.id, i]));
  for (const d of data.decisions) {
    const i = txIndex.get(d.transactionId);
    if (d.tier !== "personal" || answered.has(d.transactionId) || i == null) continue;
    const t = data.transactions[i];
    d.sealed = sealLocally(t, { score: d.score ?? 0, reason: d.reason, signals: d.signals });
    d.private = true;
    d.reason = PRIVATE_REASON;
    d.signals = [];
    data.transactions[i] = redactTransaction(t);
  }
  await db.collection("transactions").insertMany(copy(data.transactions));
  await db.collection("calendar").insertMany(copy(data.calendar));
  await db.collection("receipts").insertMany(copy(data.receipts));
  await db.collection("decisions").insertMany(copy(data.decisions));
  if (data.feedback.length) await db.collection("feedback").insertMany(copy(data.feedback));
  // time-series history: one "scored" point per charge, one "paid" point per payout
  const txById = new Map(data.transactions.map((t) => [t.id, t]));
  await resetTimeSeries(db, data.decisions.flatMap((d) => {
    const t = txById.get(d.transactionId);
    if (!t) return [];
    const scored = { at: new Date(t.timestamp), meta: { kind: "scored" as const, employeeId: t.employeeId, tier: d.tier, category: t.category }, amount: t.amount };
    return d.paidAt && d.amountPaid != null
      ? [scored, { at: new Date(d.paidAt), meta: { kind: "paid" as const, employeeId: t.employeeId, category: t.category }, amount: d.amountPaid }]
      : [scored];
  }));

  await Promise.all([
    db.collection("transactions").createIndex({ id: 1 }, { unique: true }),
    db.collection("transactions").createIndex({ employeeId: 1, timestamp: -1 }),
    db.collection("transactions").createIndex({ status: 1 }),
    db.collection("decisions").createIndex({ transactionId: 1 }, { unique: true }),
    db.collection("decisions").createIndex({ paidAt: -1 }),
    db.collection("decisions").createIndex({ createdAt: -1 }),
    db.collection("calendar").createIndex({ employeeId: 1, start: 1 }),
    db.collection("receipts").createIndex({ employeeId: 1 }),
    db.collection("employees").createIndex({ id: 1 }, { unique: true }),
    db.collection("employees").createIndex({ phone: 1 }),
    db.collection("payouts").createIndex({ transactionId: 1 }),
  ]);

  const tiers = { work: 0, unsure: 0, personal: 0 };
  for (const d of data.decisions) tiers[d.tier]++;
  return {
    employees: data.employees.length,
    transactions: data.transactions.length,
    calendar: data.calendar.length,
    receipts: data.receipts.length,
    tiers,
    paid: data.decisions.filter((d) => d.paidAt).length,
    tripDays: data.tripDays,
  };
}
