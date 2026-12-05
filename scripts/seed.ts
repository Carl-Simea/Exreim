/**
 * Seeds Mongo with 1 company, 3 employees, 60 days of charges and fake calendar events.
 * Wipes the seeded collections first. Deterministic (seeded RNG) so every run looks the same.
 *
 *   npm run seed
 *   npm run seed -- --dry   (print what would be written, no db needed)
 *
 * All transactions are inserted with status "new" so the scoring agent has work to do.
 */
import "dotenv/config";
import { config as loadEnv } from "dotenv";
import { MongoClient } from "mongodb";
import type { CalendarEvent, Company, Employee, Transaction } from "../lib/types";

loadEnv({ path: ".env.local" });

// ---------- helpers ----------

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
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

/** Wall-clock time in a timezone -> real Date. */
function zoned(day: Date, hour: number, minute: number, tz: string): Date {
  const guess = new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute),
  );
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(guess)
      .map((p) => [p.type, p.value]),
  );
  const asIfUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() - (asIfUtc - guess.getTime()));
}

const NY = "America/New_York";
const CHI = "America/Chicago";

// ---------- places ----------

const OFFICE = { lat: 40.7549, lng: -73.984, city: "New York, NY" }; // Midtown
const CHICAGO_HOTEL = { lat: 41.8723, lng: -87.6243 };
const CHICAGO_CLIENT = { lat: 41.8789, lng: -87.6359 }; // West Loop
const ORD = { lat: 41.9742, lng: -87.9073 };
const LGA = { lat: 40.7769, lng: -73.874 };

const restaurantsNearOffice = [
  "Keens Steakhouse",
  "The Smith Midtown",
  "Le Bernardin",
  "Gallaghers Steakhouse",
  "Marea",
];
const lunchSpots = ["Sweetgreen", "Chipotle", "Pret A Manger", "Joe & The Juice", "Dig"];
const neighborhoodSpots = ["Joe's Pizza", "Sushi Nakazawa", "Carbone", "Lucali", "Via Carota"];
const chicagoRestaurants = ["RPM Steak", "Girl & The Goat", "Au Cheval", "Portillo's"];

// ---------- people ----------

const company: Company = { id: "co_acme", name: "Acme Analytics" };

const employees: Employee[] = [
  {
    id: "emp_maya",
    companyId: company.id,
    name: "Maya Chen",
    phone: "+15555550101",
    office: OFFICE,
    home: { lat: 40.7265, lng: -73.9815 }, // East Village
    workHours: { start: 9, end: 18, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
  {
    id: "emp_jordan",
    companyId: company.id,
    name: "Jordan Ellis",
    phone: "+15555550102",
    office: OFFICE,
    home: { lat: 40.6782, lng: -73.9442 }, // Crown Heights
    workHours: { start: 8, end: 17, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
  {
    id: "emp_priya",
    companyId: company.id,
    name: "Priya Raman",
    phone: "+15555550103",
    office: OFFICE,
    home: { lat: 40.7831, lng: -73.9712 }, // Upper West Side
    workHours: { start: 10, end: 19, days: [1, 2, 3, 4, 5] },
    timezone: NY,
  },
];

// ---------- generation ----------

const DAYS = 60;
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const dayAt = (daysAgo: number) => new Date(today.getTime() - daysAgo * 86_400_000);

// Chicago trip: the Tue-Thu of the week ~2 weeks ago, for Maya.
const tripTue = (() => {
  const d = dayAt(14);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1);
  return d;
})();
const tripDays = [0, 1, 2].map((i) => new Date(tripTue.getTime() + i * 86_400_000));
const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();
const onTrip = (empId: string, day: Date) =>
  empId === "emp_maya" && tripDays.some((t) => sameDay(t, day));

const transactions: Transaction[] = [];
const calendar: CalendarEvent[] = [];
let txnSeq = 0;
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
  tz = emp.timezone,
) {
  const ts = zoned(day, hour, minute, tz);
  if (ts.getTime() > Date.now()) return; // never seed charges in the future
  transactions.push({
    id: `txn_${String(++txnSeq).padStart(4, "0")}`,
    employeeId: emp.id,
    merchant,
    category,
    amount,
    timestamp: ts.toISOString(),
    ...jitter(where, 0.002),
    status: "new",
  });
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

const clientNames = ["Northwind", "Globex", "Initech", "Umbrella Health", "Stark Logistics"];

for (const emp of employees) {
  const isMaya = emp.id === "emp_maya";

  for (let ago = DAYS - 1; ago >= 0; ago--) {
    const day = dayAt(ago);
    const dow = day.getUTCDay();
    const workday = emp.workHours.days.includes(dow);

    if (onTrip(emp.id, day)) continue; // trip handled below

    if (workday) {
      // Morning ride to office some days (work-ish if from home to office in the AM)
      if (chance(0.25)) {
        charge(emp, day, emp.workHours.start - 1, int(0, 50), "Uber", "rideshare", money(14, 38), emp.home);
      }
      // Lunch near office
      if (chance(0.55)) {
        charge(emp, day, 12, int(5, 55), pick(lunchSpots), "restaurant", money(11, 19), jitter(OFFICE));
      }
      // Office supplies
      if (chance(0.06)) {
        charge(emp, day, int(10, 16), int(0, 59), "Staples", "office_supplies", money(18, 140), jitter(OFFICE, 0.003));
      }
      // CVS near office mid-day: genuinely ambiguous
      if (chance(0.05)) {
        charge(emp, day, int(11, 16), int(0, 59), "CVS Pharmacy", "pharmacy", money(6, 42), jitter(OFFICE, 0.003));
      }
      // Client dinner w/ matching calendar event (sales-y people do more)
      if (chance(isMaya ? 0.12 : 0.05)) {
        const client = pick(clientNames);
        const spot = pick(restaurantsNearOffice);
        const loc = jitter(OFFICE, 0.006);
        event(emp, `Dinner w/ ${client}`, "client_dinner", zoned(day, 19, 0, NY), zoned(day, 21, 0, NY), {
          ...loc,
          label: spot,
        });
        charge(emp, day, 21, int(0, 25), spot, "restaurant", money(140, 420), loc);
        if (chance(0.7)) {
          charge(emp, day, 21, int(30, 59), "Uber", "rideshare", money(18, 46), loc);
        }
      } else if (chance(0.06)) {
        // Late uber home after working late, no event: unsure
        charge(emp, day, int(21, 23), int(0, 59), "Uber", "rideshare", money(16, 40), jitter(OFFICE));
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
      charge(emp, day, int(9, 20), int(0, 59), "CVS Pharmacy", "pharmacy", money(5, 55), jitter(emp.home, 0.004));
    }
    // Netflix bills on the 3rd
    if (day.getUTCDate() === 3) {
      charge(emp, day, 4, 12, "Netflix", "subscription", 15.49, emp.home);
    }
  }
}

// ---------- Maya's Chicago trip (Tue-Thu) ----------
{
  const maya = employees[0];
  const [tue, wed, thu] = tripDays;
  event(maya, "Chicago: Northwind onsite", "travel", zoned(tue, 7, 0, NY), zoned(thu, 20, 0, CHI), {
    ...CHICAGO_CLIENT,
    label: "Northwind HQ, Chicago",
  });
  event(maya, "Dinner w/ Northwind exec team", "client_dinner", zoned(wed, 19, 0, CHI), zoned(wed, 21, 30, CHI), {
    ...CHICAGO_CLIENT,
    label: "RPM Steak",
  });

  charge(maya, tue, 5, 40, "Uber", "rideshare", 42.18, maya.home, NY); // to LGA
  charge(maya, tue, 6, 15, "Hudson News", "convenience", 8.47, LGA, NY);
  charge(maya, tue, 9, 5, "Uber", "rideshare", 58.6, ORD, CHI);
  charge(maya, tue, 12, 40, "Portillo's", "restaurant", 17.25, CHICAGO_CLIENT, CHI);
  charge(maya, tue, 19, 50, "Au Cheval", "restaurant", 46.8, CHICAGO_HOTEL, CHI);

  charge(maya, wed, 7, 30, "Starbucks", "coffee", 7.95, CHICAGO_HOTEL, CHI);
  charge(maya, wed, 8, 20, "Uber", "rideshare", 14.3, CHICAGO_HOTEL, CHI);
  charge(maya, wed, 12, 15, "Sweetgreen", "restaurant", 16.4, CHICAGO_CLIENT, CHI);
  charge(maya, wed, 21, 40, "RPM Steak", "restaurant", 612.5, CHICAGO_CLIENT, CHI);
  charge(maya, wed, 22, 5, "Uber", "rideshare", 12.9, CHICAGO_CLIENT, CHI);
  charge(maya, wed, 15, 10, "CVS Pharmacy", "pharmacy", 23.67, CHICAGO_HOTEL, CHI); // forgot toothpaste: unsure

  charge(maya, thu, 7, 45, "Starbucks", "coffee", 6.75, CHICAGO_HOTEL, CHI);
  charge(maya, thu, 11, 0, "Hilton Chicago", "hotel", 687.42, CHICAGO_HOTEL, CHI); // 2 nights, charged at checkout
  charge(maya, thu, 13, 5, "Girl & The Goat", "restaurant", 38.9, CHICAGO_CLIENT, CHI);
  charge(maya, thu, 15, 30, "Uber", "rideshare", 61.2, CHICAGO_CLIENT, CHI); // to ORD
  charge(maya, thu, 21, 10, "Uber", "rideshare", 39.55, LGA, NY); // LGA home
}

transactions.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
transactions.forEach((t, i) => (t.id = `txn_${String(i + 1).padStart(4, "0")}`));

// Placeholder policy so the app works before lib/policy lands. lib/policy owns the real shape.
const policy = {
  companyId: company.id,
  autoPayLimit: 500,
  approvalOver: 500,
  workCategories: ["rideshare", "hotel", "office_supplies", "restaurant", "coffee"],
  blockedCategories: ["subscription", "groceries"],
  updatedAt: new Date().toISOString(),
};

// ---------- write ----------

async function main() {
  if (process.argv.includes("--dry")) {
    const byCat: Record<string, number> = {};
    for (const t of transactions) byCat[t.category] = (byCat[t.category] ?? 0) + 1;
    console.log({ employees: employees.length, transactions: transactions.length, calendar: calendar.length, byCat });
    console.log("chicago trip:", tripDays.map((d) => d.toISOString().slice(0, 10)));
    console.log(transactions.filter((t) => t.employeeId === "emp_maya").slice(-6));
    return;
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set. Copy .env.example to .env.local and fill it in.");
  const client = await new MongoClient(uri).connect();
  const dbName = client.options.dbName && client.options.dbName !== "test" ? client.options.dbName : "reimburse";
  const db = client.db(dbName);

  const names = ["companies", "employees", "transactions", "calendar", "policy", "decisions", "feedback"];
  for (const n of names) await db.collection(n).deleteMany({});

  await db.collection("companies").insertOne({ ...company });
  await db.collection("employees").insertMany(employees.map((e) => ({ ...e })));
  await db.collection("transactions").insertMany(transactions.map((t) => ({ ...t })));
  await db.collection("calendar").insertMany(calendar.map((c) => ({ ...c })));
  await db.collection("policy").insertOne({ ...policy });

  await db.collection("transactions").createIndex({ id: 1 }, { unique: true });
  await db.collection("transactions").createIndex({ employeeId: 1, timestamp: -1 });
  await db.collection("transactions").createIndex({ status: 1 });
  await db.collection("decisions").createIndex({ transactionId: 1 }, { unique: true });
  await db.collection("decisions").createIndex({ paidAt: -1 });
  await db.collection("calendar").createIndex({ employeeId: 1, start: 1 });
  await db.collection("employees").createIndex({ id: 1 }, { unique: true });

  console.log(
    `seeded db "${dbName}": ${employees.length} employees, ${transactions.length} transactions, ${calendar.length} calendar events`,
  );
  console.log(`chicago trip: ${tripDays.map((d) => d.toISOString().slice(0, 10)).join(", ")}`);
  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
