/**
 * Deterministic 60-day sample of card charges with receipts and ground-truth labels.
 * The backtest uses it when MongoDB isn't configured or has no charges yet, and
 * `simulateItems` fills in receipts for real charges that have none. Pure.
 */
import { cityFromName } from "./cities";
import type { EmployeeInfo, LedgerTx } from "./ledger";
import type { LineItem } from "./types";

export type SampleEmployee = { id: string; name: string; role: string; office: string; timezone: string; lat: number; lng: number };
export type SampleCharge = LedgerTx & { label: "work" | "personal" };
export type SampleData = { employees: SampleEmployee[]; charges: SampleCharge[]; items: Record<string, LineItem[]> };

const OFFICES = {
  nyc: { city: "New York, NY", tz: "America/New_York", lat: 40.7549, lng: -73.984 },
  chicago: { city: "Chicago, IL", tz: "America/Chicago", lat: 41.8789, lng: -87.6359 },
  sf: { city: "San Francisco, CA", tz: "America/Los_Angeles", lat: 37.7897, lng: -122.3942 },
} as const;
type OfficeKey = keyof typeof OFFICES;

const PEOPLE: { id: string; name: string; role: string; office: OfficeKey; sales: boolean }[] = [
  { id: "emp_maya", name: "Maya Chen", role: "Account Executive", office: "nyc", sales: true },
  { id: "emp_jordan", name: "Jordan Ellis", role: "Engineer", office: "nyc", sales: false },
  { id: "emp_priya", name: "Priya Raman", role: "Product Manager", office: "nyc", sales: false },
  { id: "emp_diego", name: "Diego Alvarez", role: "Sales Director", office: "chicago", sales: true },
  { id: "emp_sam", name: "Sam Okafor", role: "Solutions Engineer", office: "sf", sales: true },
  { id: "emp_ava", name: "Ava Lindqvist", role: "Office Manager", office: "sf", sales: false },
];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Wall-clock time in a timezone -> ISO string. */
function zoned(dayUtc: Date, hour: number, minute: number, tz: string): string {
  const guess = new Date(Date.UTC(dayUtc.getUTCFullYear(), dayUtc.getUTCMonth(), dayUtc.getUTCDate(), hour, minute));
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(guess)
      .map((x) => [x.type, x.value]),
  );
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess.getTime() - (asIfUtc - guess.getTime())).toISOString();
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Split `total` across `parts` with jitter, cents-exact. */
function splitAmount(rand: () => number, total: number, parts: number): number[] {
  const w = Array.from({ length: parts }, () => 0.6 + rand());
  const sum = w.reduce((a, b) => a + b, 0);
  const out = w.map((x) => r2((x / sum) * total));
  out[out.length - 1] = r2(total - out.slice(0, -1).reduce((a, b) => a + b, 0));
  return out;
}

const ENTREES = ["Ribeye", "Salmon", "Caesar salad", "Pasta", "Burger", "Chicken", "Tacos", "Risotto", "Steak frites", "Sushi platter"];
const DRINKS = ["Bottle of Pinot Noir", "IPA", "Old Fashioned", "Glass of wine", "Margarita", "Lager"];
const OFFICE_ITEMS = ["Printer paper 500ct", "Toner cartridge", "Sticky notes 12pk", "Gel pens 10pk", "Dry erase markers", "Paper towels 6pk", "Toilet paper 12pk", "Hand soap", "Batteries AA 8pk", "Disinfecting wipes", "Coffee filters", "Trash bags"];
const PERSONAL_ITEMS = ["Shampoo", "Toothpaste", "Candy bar", "Vitamins", "Deodorant", "Lotion", "Chips"];

/**
 * Plausible receipt for a charge. Deterministic per charge id, so reruns match.
 * Includes the cases the policy cares about: alcohol at dinners, personal items at
 * pharmacies, the odd gift card or cigarettes.
 */
export function simulateItems(tx: Pick<LedgerTx, "id" | "merchant" | "category" | "amount">): LineItem[] | undefined {
  const rand = mulberry32(hashSeed(tx.id));
  const cat = (tx.category ?? "").toLowerCase();
  const m = tx.merchant.toLowerCase();
  const amt = r2(tx.amount);
  if (/restaurant|bar|dining/.test(cat) && amt >= 30) {
    const people = Math.max(1, Math.min(6, Math.round(amt / 70)));
    const drinks = rand() < 0.55 ? Math.max(1, Math.round(people * (0.5 + rand()))) : 0;
    const drinkTotal = drinks ? r2(amt * (0.12 + rand() * 0.18)) : 0;
    const food = splitAmount(rand, r2(amt - drinkTotal), people);
    const items: LineItem[] = food.map((p) => ({ name: ENTREES[Math.floor(rand() * ENTREES.length)], quantity: 1, price: p }));
    if (drinks) items.push({ name: DRINKS[Math.floor(rand() * DRINKS.length)], quantity: drinks, price: drinkTotal });
    return items;
  }
  if (/pharmacy|convenience/.test(cat) || /cvs|walgreens|duane/.test(m)) {
    const n = 2 + Math.floor(rand() * 3);
    const prices = splitAmount(rand, amt, n);
    return prices.map((p, i) => {
      const personal = i > 0 && rand() < 0.45;
      if (i === n - 1 && rand() < 0.06) return { name: "Marlboro Gold", quantity: 1, price: p };
      return { name: (personal ? PERSONAL_ITEMS : OFFICE_ITEMS)[Math.floor(rand() * (personal ? PERSONAL_ITEMS : OFFICE_ITEMS).length)], quantity: 1, price: p };
    });
  }
  if (/office|supplies/.test(cat) || /staples|depot/.test(m)) {
    const n = 1 + Math.floor(rand() * 4);
    const prices = splitAmount(rand, amt, n);
    return prices.map((p, i) => (i === 0 && n > 1 && rand() < 0.08 ? { name: "Visa gift card", quantity: 1, price: p } : { name: OFFICE_ITEMS[Math.floor(rand() * OFFICE_ITEMS.length)], quantity: 1, price: p }));
  }
  if (/hotel|lodging/.test(cat)) return [{ name: "Room and tax", quantity: 1, price: amt }];
  return undefined; // rides, coffee: card data only
}

let cached: { day: string; data: SampleData } | null = null;

export function sampleData(days = 60): SampleData {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const key = `${today.toISOString()}|${days}`;
  if (cached?.day === key) return cached.data;

  const rand = mulberry32(7);
  const between = (a: number, b: number) => a + rand() * (b - a);
  const money = (a: number, b: number) => r2(between(a, b));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const dayAt = (ago: number) => new Date(today.getTime() - ago * 86_400_000);

  const employees: SampleEmployee[] = PEOPLE.map((p) => ({ id: p.id, name: p.name, role: p.role, office: OFFICES[p.office].city, timezone: OFFICES[p.office].tz, lat: OFFICES[p.office].lat, lng: OFFICES[p.office].lng }));
  const charges: SampleCharge[] = [];
  const items: Record<string, LineItem[]> = {};
  let seq = 0;

  const add = (
    emp: (typeof PEOPLE)[number],
    day: Date,
    hour: number,
    minute: number,
    merchant: string,
    category: string,
    amount: number,
    label: "work" | "personal",
    where: { lat: number; lng: number; tz?: string } = OFFICES[emp.office],
  ) => {
    const timestamp = zoned(day, hour, minute, where.tz ?? OFFICES[emp.office].tz);
    if (Date.parse(timestamp) > Date.now()) return;
    const tx: SampleCharge = {
      id: `smp_${String(++seq).padStart(4, "0")}`,
      employeeId: emp.id,
      merchant,
      category,
      amount,
      timestamp,
      lat: +(where.lat + between(-0.004, 0.004)).toFixed(5),
      lng: +(where.lng + between(-0.004, 0.004)).toFixed(5),
      label,
    };
    charges.push(tx);
    const li = simulateItems(tx);
    if (li) items[tx.id] = li;
  };

  // one trip per sales person, staggered
  const trips = new Map<string, { start: number; len: number; to: OfficeKey }>();
  PEOPLE.filter((p) => p.sales).forEach((p, i) => {
    const to: OfficeKey = p.office === "chicago" ? "sf" : p.office === "sf" ? "nyc" : "chicago";
    trips.set(p.id, { start: 10 + i * 11, len: 3, to });
  });

  for (const emp of PEOPLE) {
    const home = OFFICES[emp.office];
    const trip = trips.get(emp.id);
    for (let ago = days - 1; ago >= 0; ago--) {
      const day = dayAt(ago);
      const dow = new Date(zoned(day, 12, 0, home.tz)).getUTCDay();
      const weekday = dow >= 1 && dow <= 5;

      if (trip && ago <= trip.start && ago > trip.start - trip.len) {
        const dest = OFFICES[trip.to];
        const where = { lat: dest.lat, lng: dest.lng, tz: dest.tz };
        const first = ago === trip.start;
        const last = ago === trip.start - trip.len + 1;
        if (first) {
          add(emp, day, 6, 10, "Uber", "rideshare", money(38, 72), "work", { lat: home.lat, lng: home.lng });
          add(emp, day, 7, 5, "Hudson News", "convenience", money(6, 14), "work", { lat: home.lat + 0.02, lng: home.lng + 0.1 });
          add(emp, day, 11, 30, "Uber", "rideshare", money(35, 66), "work", where);
        }
        add(emp, day, 8, 0, "Starbucks", "coffee", money(6, 11), "work", where);
        add(emp, day, 12, 40, pick(["Portillo's", "Sweetgreen", "Tartine", "Shake Shack"]), "restaurant", money(15, 32), "work", where);
        if (!last) add(emp, day, 20, 0, pick(["RPM Steak", "Au Cheval", "House of Prime Rib", "Keens Steakhouse"]), "restaurant", money(60, 420), "work", where);
        if (last) {
          add(emp, day, 11, 0, pick(["Hilton", "Marriott Marquis", "Hyatt Regency"]) + " " + dest.city.split(",")[0], "hotel", money(190, 395) * (trip.len - 1), "work", where);
          add(emp, day, 15, 30, "Uber", "rideshare", money(40, 75), "work", where);
        }
        continue;
      }

      if (weekday) {
        if (chance(0.5)) add(emp, day, 12, Math.floor(between(0, 59)), pick(["Sweetgreen", "Chipotle", "Pret A Manger", "Dig"]), "restaurant", money(11, 19), chance(0.15) ? "work" : "personal");
        if (chance(emp.sales ? 0.14 : 0.04)) add(emp, day, 20, 30, pick(["Le Bernardin", "Marea", "The Smith", "Gallaghers Steakhouse", "Bayside Grill"]), "restaurant", money(120, 460), "work");
        if (chance(emp.sales ? 0.18 : 0.05)) add(emp, day, Math.floor(between(9, 18)), 10, pick(["Uber", "Lyft"]), "rideshare", money(12, 78), "work");
        if (chance(0.06)) add(emp, day, 10, 15, "Starbucks", "coffee", money(6, 24), "work");
        if (chance(emp.role === "Office Manager" ? 0.25 : 0.04)) add(emp, day, 14, 20, pick(["Staples", "Office Depot"]), "office_supplies", money(18, 160), "work");
        if (chance(emp.role === "Office Manager" ? 0.18 : 0.05)) add(emp, day, 15, 5, "Corner Pharmacy", "pharmacy", money(8, 70), chance(0.6) ? "work" : "personal");
      } else {
        if (chance(0.04)) add(emp, day, 13, 0, pick(["Staples", "Uber", "Starbucks"]), pick(["office_supplies", "rideshare", "coffee"]), money(10, 80), "work");
        if (chance(0.45)) add(emp, day, 19, 30, pick(["Joe's Pizza", "Via Carota", "Lucali", "Tacombi"]), "restaurant", money(30, 180), "personal", { lat: home.lat + 0.03, lng: home.lng - 0.01 });
      }
      if (chance(weekday ? 0.12 : 0.4)) add(emp, day, 18, 0, pick(["Whole Foods Market", "Trader Joe's"]), "groceries", money(24, 160), "personal");
      if (day.getUTCDate() === 3) add(emp, day, 4, 12, "Netflix", "subscription", 15.49, "personal");
    }
  }

  // flights, booked ~12 days before each trip. Own rng so the rest of the sample doesn't shift.
  const frand = mulberry32(31);
  const AIRLINE: Record<OfficeKey, string> = { nyc: "Delta Air Lines", chicago: "United Airlines", sf: "Alaska Airlines" };
  const CODE: Record<OfficeKey, string> = { nyc: "JFK", chicago: "ORD", sf: "SFO" };
  const FARE: Record<string, number> = { "chicago-nyc": 289, "chicago-sf": 349, "nyc-sf": 449 };
  let flightNo = 0;
  for (const emp of PEOPLE) {
    const trip = trips.get(emp.id);
    if (!trip) continue;
    const ago = trip.start + 12;
    const markup = flightNo++ === 1 ? 1.48 + frand() * 0.2 : 0.88 + frand() * 0.22; // one last-minute pricey fare
    const amount = r2(FARE[[emp.office, trip.to].sort().join("-")] * markup);
    if (ago >= days) continue;
    const home = OFFICES[emp.office];
    const timestamp = zoned(dayAt(ago), 10, 15, home.tz);
    if (Date.parse(timestamp) > Date.now()) continue;
    const tx: SampleCharge = { id: `smp_${String(++seq).padStart(4, "0")}`, employeeId: emp.id, merchant: AIRLINE[emp.office], category: "airline", amount, timestamp, lat: home.lat, lng: home.lng, label: "work" };
    charges.push(tx);
    items[tx.id] = [{ name: `Round trip ${CODE[emp.office]} → ${CODE[trip.to]} · economy`, quantity: 1, price: amount }];
  }

  charges.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const data = { employees, charges, items };
  cached = { day: key, data };
  return data;
}

export function employeeInfo(e: { id: string; office?: string | { city?: string }; timezone?: string }): EmployeeInfo {
  const city = typeof e.office === "string" ? e.office : e.office?.city;
  return { homeCity: cityFromName(city) ?? "nyc", timezone: e.timezone ?? "America/New_York" };
}
