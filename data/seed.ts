// Fake data: 1 company, 3 employees, 60 days of card charges (Oct 7 – Dec 5, 2026),
// calendar events and work trips. Deterministic (seeded RNG) so the demo never changes.
import type { CalendarEvent, Charge, Company, Employee, Trip } from "../lib/types";

// ---------- deterministic helpers ----------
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
const chance = (p: number) => rand() < p;
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
const money = (a: number, b: number) => Math.round((a + rand() * (b - a)) * 100) / 100;
const int = (a: number, b: number) => Math.floor(a + rand() * (b - a + 1));
const pad = (n: number) => String(n).padStart(2, "0");

function addDays(date: string, n: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekdayOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();
// US DST ended Nov 1, 2026
const nyOff = (date: string) => (date >= "2026-11-01" ? "-05:00" : "-04:00");
const chiOff = (date: string) => (date >= "2026-11-01" ? "-06:00" : "-05:00");
const at = (date: string, h: number, m: number, off: string) => `${date}T${pad(h)}:${pad(m)}:00${off}`;
const near = (p: { lat: number; lng: number }, km = 0.4) => ({
  lat: +(p.lat + (rand() - 0.5) * (km / 55)).toFixed(5),
  lng: +(p.lng + (rand() - 0.5) * (km / 42)).toFixed(5),
});

// ---------- places ----------
const OFFICE = { lat: 40.7536, lng: -73.9832 }; // Midtown, near Bryant Park
const CHICAGO_MARRIOTT = { lat: 41.8917, lng: -87.6243 };
const CHICAGO = { lat: 41.8781, lng: -87.6298 };
const BOSTON = { lat: 42.3601, lng: -71.0589 };

// ---------- company & people ----------
export const company: Company = {
  id: "co-1",
  name: "Brightpath Analytics",
  office: { ...OFFICE, city: "New York", address: "1 Bryant Park, New York, NY" },
  workHours: { start: 9, end: 18 },
};

export const employees: Employee[] = [
  { id: "emp-1", companyId: "co-1", name: "Maya Chen", role: "Account Executive", phone: "+15555550101", home: { lat: 40.6782, lng: -73.9442 } },
  { id: "emp-2", companyId: "co-1", name: "Jordan Rivera", role: "Software Engineer", phone: "+15555550102", home: { lat: 40.7644, lng: -73.9235 } },
  { id: "emp-3", companyId: "co-1", name: "Priya Patel", role: "Operations Lead", phone: "+15555550103", home: { lat: 40.7178, lng: -74.0431 } },
];

// ---------- trips ----------
export const trips: Trip[] = [
  { id: "trip-1", employeeId: "emp-1", city: "Chicago", ...CHICAGO, startDate: "2026-11-30", endDate: "2026-12-03", purpose: "Acme Corp onsite" },
  { id: "trip-2", employeeId: "emp-3", city: "Boston", ...BOSTON, startDate: "2026-10-20", endDate: "2026-10-22", purpose: "Northwind vendor review" },
];
const onTrip = (empId: string, date: string) =>
  trips.some((t) => t.employeeId === empId && date >= t.startDate && date <= t.endDate);

// ---------- calendar ----------
export const calendarEvents: CalendarEvent[] = [];
const END_DATE = "2026-12-05";
const DAYS = 60;
const dates = Array.from({ length: DAYS }, (_, i) => addDays(END_DATE, i - (DAYS - 1)));

let evN = 0;
const ev = (employeeId: string, title: string, start: string, end: string, location?: string) =>
  calendarEvents.push({ id: `ev-${++evN}`, employeeId, title, start, end, location });

for (const date of dates) {
  const wd = weekdayOf(date);
  if (wd === 0 || wd === 6) continue;
  for (const e of employees) {
    if (onTrip(e.id, date)) continue;
    ev(e.id, "Daily standup", at(date, 9, 30, nyOff(date)), at(date, 9, 45, nyOff(date)), "Zoom");
  }
}
// Maya's Chicago trip
ev("emp-1", "Flight to Chicago (UA 1543)", at("2026-11-30", 7, 0, nyOff("2026-11-30")), at("2026-11-30", 9, 15, chiOff("2026-11-30")), "LGA → ORD");
ev("emp-1", "Acme Corp onsite – day 1", at("2026-12-01", 9, 0, chiOff("2026-12-01")), at("2026-12-01", 17, 0, chiOff("2026-12-01")), "Acme HQ, Chicago");
ev("emp-1", "Acme Corp onsite – day 2", at("2026-12-02", 9, 0, chiOff("2026-12-02")), at("2026-12-02", 17, 0, chiOff("2026-12-02")), "Acme HQ, Chicago");
ev("emp-1", "Flight home (UA 2210)", at("2026-12-03", 14, 0, chiOff("2026-12-03")), at("2026-12-03", 17, 10, nyOff("2026-12-03")), "ORD → LGA");
// DEMO: the client dinner
ev("emp-1", "Client dinner 7pm – Brightline", at("2026-12-04", 19, 0, nyOff("2026-12-04")), at("2026-12-04", 21, 0, nyOff("2026-12-04")), "Joe's Tavern, Midtown");
// A few others
ev("emp-2", "Team lunch", at("2026-11-12", 12, 0, nyOff("2026-11-12")), at("2026-11-12", 13, 0, nyOff("2026-11-12")), "Midtown");
ev("emp-3", "Northwind vendor review", at("2026-10-21", 10, 0, nyOff("2026-10-21")), at("2026-10-21", 16, 0, nyOff("2026-10-21")), "Boston");
ev("emp-3", "Customer lunch – Halcyon", at("2026-11-18", 12, 30, nyOff("2026-11-18")), at("2026-11-18", 13, 30, nyOff("2026-11-18")), "Midtown");

// ---------- charges ----------
const charges: Charge[] = [];
let chN = 0;
const charge = (c: Omit<Charge, "id"> & { id?: string }) =>
  charges.push({ id: c.id ?? `ch-${String(++chN).padStart(4, "0")}`, ...c } as Charge);

const LUNCH = ["SWEETGREEN 0312", "CHIPOTLE 1123", "SHAKE SHACK 0045", "PRET A MANGER 0067", "DIG INN 0219"];
const COFFEE = ["STARBUCKS STORE 09211", "BLUE BOTTLE COFFEE 12"];
const GROCERY: Record<string, string> = { "emp-1": "WHOLEFDS MKT 10234", "emp-2": "KEY FOOD 1187", "emp-3": "TRADER JOE S #552" };
const STAPLES_DAYS: Record<string, string[]> = {
  "emp-1": ["2026-10-14", "2026-11-17"],
  "emp-2": ["2026-10-28"],
  "emp-3": ["2026-10-09", "2026-11-05", "2026-11-24"],
};

for (const date of dates) {
  const wd = weekdayOf(date);
  const off = nyOff(date);
  for (const e of employees) {
    if (onTrip(e.id, date)) continue;
    if (wd >= 1 && wd <= 5) {
      if (chance(0.6)) charge({ employeeId: e.id, merchantRaw: pick(COFFEE), amount: money(4.5, 7.5), timestamp: at(date, 8, int(30, 59), off), ...near(OFFICE) });
      if (chance(0.8)) charge({ employeeId: e.id, merchantRaw: pick(LUNCH), amount: money(11, 18), timestamp: at(date, 12, int(0, 59), off), ...near(OFFICE) });
      if (chance(0.15)) charge({ employeeId: e.id, merchantRaw: "UBER *TRIP HELP.UBER.COM", amount: money(14, 32), timestamp: at(date, int(18, 20), int(0, 59), off), ...near(OFFICE) });
      if (STAPLES_DAYS[e.id]?.includes(date)) charge({ employeeId: e.id, merchantRaw: "STAPLES 00123", amount: money(24, 89), timestamp: at(date, 14, int(0, 59), off), ...near(OFFICE) });
    }
    if (wd === 0 && chance(0.9)) {
      // the Sunday grocery habit
      charge({ employeeId: e.id, merchantRaw: GROCERY[e.id], amount: money(55, 130), timestamp: at(date, int(10, 11), int(0, 59), off), ...near(e.home) });
    }
    if (wd === 6) {
      if (chance(0.4)) charge({ employeeId: e.id, merchantRaw: pick(["AMC 34TH ST 14", "TICKETMASTER*NYC"]), amount: money(18, 65), timestamp: at(date, 20, int(0, 59), off), ...near(e.home, 2) });
      if (chance(0.5)) charge({ employeeId: e.id, merchantRaw: pick(["CARBONE NYC", "LUKES LOBSTER 08"]), amount: money(35, 95), timestamp: at(date, 19, int(0, 59), off), ...near(e.home, 2) });
    }
  }
}

// Subscriptions (history makes Netflix look recurring)
charge({ employeeId: "emp-1", merchantRaw: "NETFLIX.COM", amount: 15.49, timestamp: at("2026-11-01", 3, 12, nyOff("2026-11-01")), ...employees[0].home });
charge({ employeeId: "emp-2", merchantRaw: "SPOTIFY USA", amount: 11.99, timestamp: at("2026-11-03", 4, 2, nyOff("2026-11-03")), ...employees[1].home });
charge({ employeeId: "emp-2", merchantRaw: "SPOTIFY USA", amount: 11.99, timestamp: at("2026-12-03", 4, 2, nyOff("2026-12-03")), ...employees[1].home });
charge({ employeeId: "emp-2", merchantRaw: "GITHUB, INC.", amount: 4.0, timestamp: at("2026-11-10", 11, 0, nyOff("2026-11-10")), ...near(OFFICE) });

// Maya's Chicago trip extras
charge({ employeeId: "emp-1", merchantRaw: "UNITED 0162345678", amount: 412.6, timestamp: at("2026-11-19", 15, 22, nyOff("2026-11-19")), ...near(OFFICE) });
charge({ employeeId: "emp-1", merchantRaw: "UBER *TRIP HELP.UBER.COM", amount: 46.8, timestamp: at("2026-11-30", 10, 5, chiOff("2026-11-30")), lat: 41.9742, lng: -87.9073 });
charge({ employeeId: "emp-1", merchantRaw: "TST* PORTILLOS 0091", amount: 17.25, timestamp: at("2026-12-01", 12, 20, chiOff("2026-12-01")), ...near(CHICAGO) });
charge({ employeeId: "emp-1", merchantRaw: "STARBUCKS STORE 12877", amount: 6.1, timestamp: at("2026-12-02", 8, 10, chiOff("2026-12-02")), ...near(CHICAGO_MARRIOTT) });

// Priya's Boston trip
charge({ employeeId: "emp-3", merchantRaw: "AMTRAK 0451 NYP", amount: 189.0, timestamp: at("2026-10-20", 7, 40, nyOff("2026-10-20")), lat: 40.7506, lng: -73.9935 });
charge({ employeeId: "emp-3", merchantRaw: "HILTON BOS BACK BAY 0099", amount: 518.4, timestamp: at("2026-10-22", 11, 0, nyOff("2026-10-22")), lat: 42.3479, lng: -71.0791 });
charge({ employeeId: "emp-3", merchantRaw: "LEGAL SEA FOODS 31", amount: 48.3, timestamp: at("2026-10-21", 19, 15, nyOff("2026-10-21")), ...near(BOSTON) });

// ---------- the 4 demo charges ----------
export const DEMO_CHARGE_IDS = {
  hotel: "demo-hotel",
  dinner: "demo-dinner",
  netflix: "demo-netflix",
  youcom: "demo-youcom",
} as const;

charge({
  id: DEMO_CHARGE_IDS.hotel,
  employeeId: "emp-1",
  merchantRaw: "MARRIOTT CHI 0021",
  amount: 642.18,
  timestamp: at("2026-12-03", 11, 5, chiOff("2026-12-03")), // checkout during the Chicago trip
  ...CHICAGO_MARRIOTT,
});
charge({
  id: DEMO_CHARGE_IDS.dinner,
  employeeId: "emp-1",
  merchantRaw: "SQ *JOES 4421",
  amount: 54.0,
  timestamp: at("2026-12-04", 19, 40, nyOff("2026-12-04")), // calendar says "Client dinner 7pm"
  lat: 40.7559,
  lng: -73.9866,
  receipt: {
    items: [
      { name: "Steak frites", amount: 24.0 },
      { name: "Grilled salmon", amount: 16.0 },
      { name: "Draft beer", amount: 7.0, alcohol: true },
      { name: "Draft beer", amount: 7.0, alcohol: true },
    ],
  },
});
charge({
  id: DEMO_CHARGE_IDS.netflix,
  employeeId: "emp-1",
  merchantRaw: "NETFLIX.COM",
  amount: 15.49,
  timestamp: at("2026-12-01", 3, 12, nyOff("2026-12-01")),
  ...employees[0].home,
});

// Not in the keyword map on purpose: only You.com can identify it (Blue Ribbon restaurant).
// Saturday night near home, so it lands in "personal" either way; the demo point is merchant.source.
charge({
  id: DEMO_CHARGE_IDS.youcom,
  employeeId: "emp-1",
  merchantRaw: "TST* BLUE RIBBON 0093",
  amount: 86.4,
  timestamp: at("2026-12-05", 20, 10, nyOff("2026-12-05")),
  ...employees[0].home,
});

charges.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
export { charges };

export const findCharge = (id: string) => charges.find((c) => c.id === id);
