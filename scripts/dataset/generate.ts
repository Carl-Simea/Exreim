// Pure, deterministic dataset generator: same seed + end date -> same dataset.
// 1 company, 25 employees across NYC / Chicago / SF, 90 days, ~5,000 card charges with messy
// descriptors, a ground-truth `label` on every charge, calendar events that line up with the work
// ones, receipts with line items (mixed baskets, alcohol), and a Y/N feedback history.
import {
  AIRLINES, AIRPORTS, AMAZON_ITEMS, CHAINS, CITIES, CLIENTS, FIRST, HOTELS, LAST, LOCAL, PHARMACY_ITEMS, ROLE_PROFILE,
  type City, type CityKey, type Merchant, type Role,
} from "./catalog";

export type Label = "work" | "personal";

export type DsEmployee = {
  id: string;
  companyId: string;
  name: string;
  role: Role;
  phone: string;
  office: { lat: number; lng: number; city: string };
  home: { lat: number; lng: number };
  workHours: { start: number; end: number; days: number[] };
  timezone: string;
};

export type DsTransaction = {
  id: string;
  employeeId: string;
  /** raw card descriptor, messy on purpose */
  merchant: string;
  /** card-network category as the feed sends it */
  category: string;
  amount: number;
  timestamp: string;
  lat: number;
  lng: number;
  status: "paid" | "personal";
  /** ground truth */
  label: Label;
  /** clean merchant name (vector index ground truth) */
  merchantName: string;
  /** why the generator made it, for debugging the eval */
  scenario: string;
  city: CityKey;
};

export type DsLineItem = { name: string; quantity: number; price: number; alcohol?: boolean; purpose?: Label };

export type DsReceipt = {
  id: string;
  transactionId: string;
  employeeId: string;
  merchant: string;
  amount: number;
  timestamp: string;
  source: "email" | "photo";
  subtotal: number;
  tax: number;
  tip: number;
  lineItems: DsLineItem[];
  mixed: boolean;
  hasAlcohol: boolean;
};

export type DsEvent = {
  id: string;
  employeeId: string;
  title: string;
  kind: "client_dinner" | "travel" | "meeting" | "offsite";
  start: string;
  end: string;
  location: { lat: number; lng: number; label: string };
};

export type DsFeedback = {
  transactionId: string;
  employeeId: string;
  merchant: string;
  amount: number;
  answer: "Y" | "N";
  channel: "sms";
  createdAt: string;
  /** true when the employee answered against the label (2% noise) */
  noisy: boolean;
};

export type DsMerchant = { name: string; category: string; descriptors: string[] };

export type Dataset = {
  company: { id: string; name: string; offices: CityKey[] };
  employees: DsEmployee[];
  transactions: DsTransaction[];
  receipts: DsReceipt[];
  calendar: DsEvent[];
  feedback: DsFeedback[];
  merchants: DsMerchant[];
};

// ---------- rng ----------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = {
  next: () => number;
  chance: (p: number) => boolean;
  int: (lo: number, hi: number) => number;
  range: (lo: number, hi: number) => number;
  pick: <T>(xs: readonly T[]) => T;
  money: (lo: number, hi: number) => number;
};

function makeRng(seed: number): Rng {
  const next = mulberry32(seed);
  const range = (lo: number, hi: number) => lo + (hi - lo) * next();
  return {
    next,
    chance: (p) => next() < p,
    int: (lo, hi) => Math.floor(range(lo, hi + 1)),
    range,
    pick: (xs) => xs[Math.floor(next() * xs.length)],
    money: (lo, hi) => Math.round(range(lo, hi) * 100) / 100,
  };
}

// ---------- time ----------

/** Offset (minutes) of tz from UTC at the given instant. */
function tzOffset(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - utcMs) / 60000;
}

/** Local wall time (day = UTC midnight of the calendar date) -> ISO string. */
function at(day: Date, hour: number, tz: string): string {
  const wall = day.getTime() + Math.round(hour * 60) * 60000;
  const guess = wall - tzOffset(wall, tz) * 60000;
  return new Date(wall - tzOffset(guess, tz) * 60000).toISOString();
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const dow = (d: Date) => d.getUTCDay();

// ---------- geo ----------

function jitter(rng: Rng, lat: number, lng: number, km: number) {
  const r = km * Math.sqrt(rng.next());
  const t = rng.range(0, Math.PI * 2);
  return {
    lat: Math.round((lat + (r / 111) * Math.cos(t)) * 1e5) / 1e5,
    lng: Math.round((lng + (r / (111 * Math.cos((lat * Math.PI) / 180))) * Math.sin(t)) * 1e5) / 1e5,
  };
}

// ---------- descriptors ----------

const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const REST = ["CHIPOTLE", "SWEETGREEN", "THAI VILLA", "JOES PIZZA", "DIG", "BY CHLOE"];

function descriptor(rng: Rng, m: Merchant, city: City, ts: string): string {
  const d = new Date(ts);
  const digits = (n: number) => Array.from({ length: n }, () => rng.int(0, 9)).join("");
  return rng
    .pick(m.descriptors)
    .replace("{n}", digits(rng.int(3, 5)))
    .replace("{n8}", digits(8))
    .replace("{N}", `${rng.pick(["1", "2", "H", "K"])}${digits(2)}${rng.pick(["L", "Q", "T", "X"])}${digits(2)}${rng.pick(["A", "M", "Z"])}${digits(1)}`)
    .replace("{city}", city.name.toUpperCase())
    .replace("{city3}", city.name.slice(0, 3).toUpperCase())
    .replace("{ST}", city.state)
    .replace("{DOW}", DOW[d.getUTCDay()])
    .replace("{H}", String(rng.int(1, 11)))
    .replace("{AP}", AIRPORTS[city.key].code)
    .replace("{rest}", rng.pick(REST));
}

// ---------- generator ----------

export type GenerateOptions = { seed?: number; days?: number; end?: Date; employees?: number };

export function generateDataset(opts: GenerateOptions = {}): Dataset {
  const rng = makeRng(opts.seed ?? 20261205);
  const days = opts.days ?? 90;
  const endDay = opts.end ?? new Date();
  // calendar day (UTC midnight) of the last generated day: yesterday
  const last = addDays(new Date(Date.UTC(endDay.getUTCFullYear(), endDay.getUTCMonth(), endDay.getUTCDate())), -1);
  const first = addDays(last, -(days - 1));

  const company = { id: "co_northwind", name: "Northwind Labs", offices: ["nyc", "chi", "sf"] as CityKey[] };

  // ---- employees ----
  const plan: [CityKey, Role][] = [
    ["nyc", "exec"], ["nyc", "sales"], ["nyc", "sales"], ["nyc", "account exec"], ["nyc", "engineer"], ["nyc", "engineer"],
    ["nyc", "product"], ["nyc", "marketing"], ["nyc", "ops"], ["nyc", "customer success"],
    ["chi", "sales"], ["chi", "account exec"], ["chi", "engineer"], ["chi", "engineer"], ["chi", "design"], ["chi", "ops"],
    ["chi", "customer success"], ["chi", "marketing"],
    ["sf", "exec"], ["sf", "engineer"], ["sf", "engineer"], ["sf", "product"], ["sf", "sales"], ["sf", "design"], ["sf", "customer success"],
  ];
  const employees: DsEmployee[] = plan.slice(0, opts.employees ?? plan.length).map(([ck, role], i) => {
    const c = CITIES[ck];
    const start = rng.pick([8, 8.5, 9, 9, 9.5, 10]);
    return {
      id: `emp_${String(i + 1).padStart(2, "0")}`,
      companyId: company.id,
      name: `${FIRST[i]} ${LAST[i]}`,
      role,
      phone: `+1555550${String(200 + i).padStart(4, "0")}`,
      office: { lat: c.lat, lng: c.lng, city: c.name },
      home: jitter(rng, c.lat, c.lng, rng.range(3, 10)),
      workHours: { start, end: start + rng.pick([8, 8.5, 9]), days: [1, 2, 3, 4, 5] },
      timezone: c.tz,
    };
  });

  const transactions: DsTransaction[] = [];
  const receipts: DsReceipt[] = [];
  const calendar: DsEvent[] = [];
  let txSeq = 0;
  let evSeq = 0;

  const event = (e: Omit<DsEvent, "id">) => {
    const ev = { id: `ev_${String(++evSeq).padStart(5, "0")}`, ...e };
    calendar.push(ev);
    return ev;
  };

  type ChargeArgs = {
    emp: DsEmployee;
    m: Merchant;
    city: City;
    ts: string;
    where: { lat: number; lng: number };
    label: Label;
    scenario: string;
    amount?: number;
    /** probability of a receipt (email/photo) */
    receipt?: number;
    items?: DsLineItem[];
  };

  const charge = (a: ChargeArgs): DsTransaction => {
    const amount = a.amount ?? rng.money(a.m.amount[0], a.m.amount[1]);
    const tx: DsTransaction = {
      id: `dtx_${String(++txSeq).padStart(5, "0")}`,
      employeeId: a.emp.id,
      merchant: descriptor(rng, a.m, a.city, a.ts),
      category: a.m.card,
      amount,
      timestamp: a.ts,
      lat: a.where.lat,
      lng: a.where.lng,
      status: a.label === "work" ? "paid" : "personal",
      label: a.label,
      merchantName: a.m.name,
      scenario: a.scenario,
      city: a.city.key,
    };
    transactions.push(tx);
    const p = a.receipt ?? (a.label === "work" ? 0.8 : 0.2);
    if (rng.chance(p)) receipts.push(buildReceipt(tx, a.m, a.items));
    return tx;
  };

  const buildReceipt = (tx: DsTransaction, m: Merchant, given?: DsLineItem[]): DsReceipt => {
    let items = given;
    if (!items) {
      const pool = m.items ?? [[m.name, [tx.amount * 0.6, tx.amount * 0.9]]];
      items = [];
      // keep adding until we're near the pre-tax total
      const target = m.tip ? tx.amount / 1.29 : tx.amount / 1.09;
      let sum = 0;
      for (let k = 0; k < 14 && sum < target * 0.85; k++) {
        const [name, [lo, hi], alcohol] = pool[k % pool.length];
        if (hi === 0) continue;
        const qty = m.tip && tx.amount > 200 ? rng.int(1, 3) : 1;
        const price = Math.round(rng.range(lo, hi) * 100) / 100;
        items.push({ name, quantity: qty, price: Math.round(price * qty * 100) / 100, ...(alcohol ? { alcohol: true } : {}) });
        sum += price * qty;
      }
      if (!items.length) items.push({ name: m.name, quantity: 1, price: Math.round(target * 100) / 100 });
    }
    // reconcile: subtotal + tax + tip = amount
    const rawSub = items.reduce((s, li) => s + li.price, 0);
    const tipRate = m.tip ? 0.2 : 0;
    const taxRate = 0.08875;
    const sub = Math.round((tx.amount / (1 + taxRate + tipRate)) * 100) / 100;
    const scale = rawSub > 0 ? sub / rawSub : 1;
    items = items.map((li) => ({ ...li, price: Math.round(li.price * scale * 100) / 100 }));
    const subtotal = Math.round(items.reduce((s, li) => s + li.price, 0) * 100) / 100;
    const tax = Math.round(subtotal * taxRate * 100) / 100;
    const tip = Math.round((tx.amount - subtotal - tax) * 100) / 100;
    const purposes = new Set(items.map((li) => li.purpose).filter(Boolean));
    return {
      id: `rcpt_${tx.id.slice(4)}`,
      transactionId: tx.id,
      employeeId: tx.employeeId,
      merchant: m.name,
      amount: tx.amount,
      timestamp: new Date(new Date(tx.timestamp).getTime() + rng.int(1, 40) * 60000).toISOString(),
      source: rng.chance(0.7) ? "email" : "photo",
      subtotal,
      tax,
      tip,
      lineItems: items,
      mixed: purposes.size > 1,
      hasAlcohol: items.some((li) => li.alcohol),
    };
  };

  /** Mixed basket (Amazon/CVS/Target): label = whichever side is worth more. */
  const basket = (pool: { work: [string, number][]; personal: [string, number][] }, workShare: number): { items: DsLineItem[]; amount: number; label: Label } => {
    const n = rng.int(1, 4);
    const items: DsLineItem[] = [];
    for (let k = 0; k < n; k++) {
      const purpose: Label = rng.chance(workShare) ? "work" : "personal";
      const [name, price] = rng.pick(pool[purpose]);
      items.push({ name, quantity: 1, price, purpose });
    }
    const w = items.filter((i) => i.purpose === "work").reduce((s, i) => s + i.price, 0);
    const p = items.filter((i) => i.purpose === "personal").reduce((s, i) => s + i.price, 0);
    const amount = Math.round((w + p) * 1.08875 * 100) / 100;
    return { items, amount, label: w > p ? "work" : "personal" };
  };

  // ---- trips & vacations (planned up front so daily routine can skip those days) ----
  type Trip = { emp: DsEmployee; dest: City; start: Date; nights: number; work: boolean; client: string };
  const trips: Trip[] = [];
  const away = new Map<string, Set<number>>();
  const markAway = (emp: DsEmployee, start: Date, nights: number) => {
    const s = away.get(emp.id) ?? new Set<number>();
    for (let k = 0; k <= nights; k++) s.add(addDays(start, k).getTime());
    away.set(emp.id, s);
  };
  const isAway = (emp: DsEmployee, d: Date) => away.get(emp.id)?.has(d.getTime()) ?? false;
  const homeKey = (emp: DsEmployee): CityKey => (Object.values(CITIES).find((c) => c.name === emp.office.city) ?? CITIES.nyc).key;

  for (const emp of employees) {
    const prof = ROLE_PROFILE[emp.role];
    const count = Math.floor(prof.tripsPer90d) + (rng.chance(prof.tripsPer90d % 1) ? 1 : 0);
    for (let k = 0; k < count; k++) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const start = addDays(first, rng.int(10, days - 5));
        if (dow(start) < 1 || dow(start) > 3) continue; // leave Mon-Wed
        const nights = rng.int(1, 3);
        if (Array.from({ length: nights + 1 }, (_, j) => addDays(start, j)).some((d) => isAway(emp, d))) continue;
        const options = (Object.keys(CITIES) as CityKey[]).filter((c) => c !== homeKey(emp));
        trips.push({ emp, dest: CITIES[rng.pick(options)], start, nights, work: true, client: rng.pick(CLIENTS) });
        markAway(emp, start, nights);
        break;
      }
    }
    // personal vacation: Thu/Fri -> Sun, no meetings
    if (rng.chance(0.4)) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const start = addDays(first, rng.int(5, days - 5));
        if (dow(start) !== 4 && dow(start) !== 5) continue;
        const nights = 7 - dow(start);
        if (Array.from({ length: nights + 1 }, (_, j) => addDays(start, j)).some((d) => isAway(emp, d))) continue;
        const options: CityKey[] = ["la", "den", "aus", "sea", "bos"].filter((c) => c !== homeKey(emp)) as CityKey[];
        trips.push({ emp, dest: CITIES[rng.pick(options)], start, nights, work: false, client: "" });
        markAway(emp, start, nights);
        break;
      }
    }
  }

  for (const t of trips) {
    const { emp, dest } = t;
    const home = CITIES[homeKey(emp)];
    const label: Label = t.work ? "work" : "personal";
    const scen = t.work ? `trip:${dest.key}` : `vacation:${dest.key}`;
    const end = addDays(t.start, t.nights);
    const ap = AIRPORTS[home.key];
    const dap = AIRPORTS[dest.key];
    const hotelM = rng.pick(HOTELS);
    const hotelAt = jitter(rng, dest.lat, dest.lng, 1.5);

    if (t.work) {
      event({
        employeeId: emp.id, title: `${dest.name}: ${t.client} ${rng.pick(["QBR", "kickoff", "onsite", "renewal", "workshop"])}`, kind: "travel",
        start: at(t.start, 6, home.tz), end: at(end, 22, dest.tz), location: { lat: dest.lat, lng: dest.lng, label: `${dest.name}, ${dest.state}` },
      });
    }
    // flight booked 5-25 days before, from home in the evening
    const booked = new Date(Math.max(first.getTime(), addDays(t.start, -rng.int(5, 25)).getTime()));
    const air = rng.pick(AIRLINES);
    const fare = rng.money(air.amount[0], air.amount[1]);
    charge({ emp, m: air, city: home, ts: at(booked, rng.range(19, 22.5), home.tz), where: emp.home, label, scenario: `${scen}:flight`, amount: fare, receipt: t.work ? 0.95 : 0.6, items: [{ name: `${ap.code}-${dap.code} round trip`, quantity: 1, price: fare }] });
    // ride to the airport
    charge({ emp, m: CHAINS.uber, city: home, ts: at(t.start, rng.range(5.5, 8), home.tz), where: emp.home, label, scenario: `${scen}:airport-ride`, amount: rng.money(38, 75) });
    if (rng.chance(0.5)) charge({ emp, m: CHAINS.hudson, city: home, ts: at(t.start, rng.range(7, 9), home.tz), where: ap, label, scenario: `${scen}:airport-snack` });
    charge({ emp, m: CHAINS.uber, city: dest, ts: at(t.start, rng.range(11, 13.5), dest.tz), where: dap, label, scenario: `${scen}:arrival-ride`, amount: rng.money(28, 70) });
    for (let k = 0; k <= t.nights; k++) {
      const d = addDays(t.start, k);
      if (k > 0) charge({ emp, m: rng.pick(LOCAL.coffee), city: dest, ts: at(d, rng.range(7.5, 9), dest.tz), where: hotelAt, label, scenario: `${scen}:coffee` });
      if (k < t.nights) {
        const lunch = rng.pick(LOCAL.lunch);
        charge({ emp, m: lunch, city: dest, ts: at(d, rng.range(12, 13.5), dest.tz), where: jitter(rng, dest.lat, dest.lng, 2), label, scenario: `${scen}:lunch` });
        const dinnerM = t.work && rng.chance(0.6) ? rng.pick(LOCAL.fancy) : rng.pick(LOCAL.casual);
        const dinnerAt = jitter(rng, dest.lat, dest.lng, 2);
        const start = rng.range(18.5, 20);
        if (t.work && dinnerM.tip && LOCAL.fancy.includes(dinnerM)) {
          event({ employeeId: emp.id, title: `Dinner w/ ${t.client}`, kind: "client_dinner", start: at(d, start, dest.tz), end: at(d, start + 2, dest.tz), location: { ...dinnerAt, label: dinnerM.name } });
        }
        charge({ emp, m: dinnerM, city: dest, ts: at(d, start + rng.range(1.3, 2), dest.tz), where: dinnerAt, label, scenario: `${scen}:dinner` });
        if (rng.chance(0.4)) charge({ emp, m: rng.pick([CHAINS.uber, CHAINS.lyft]), city: dest, ts: at(d, start + rng.range(2.1, 2.6), dest.tz), where: dinnerAt, label, scenario: `${scen}:ride-back` });
      }
    }
    // a personal splurge on a work trip: the classic trap
    if (t.work && rng.chance(0.45)) {
      charge({ emp, m: CHAINS.uniqlo, city: dest, ts: at(addDays(t.start, rng.int(0, t.nights)), rng.range(17, 18.5), dest.tz), where: jitter(rng, dest.lat, dest.lng, 2), label: "personal", scenario: `${scen}:personal-shopping`, receipt: 0.1 });
    }
    // hotel posts at checkout
    const nightly = rng.money(hotelM.amount[0], hotelM.amount[1]);
    const hotelTotal = Math.round(nightly * t.nights * 1.15 * 100) / 100;
    charge({ emp, m: hotelM, city: dest, ts: at(end, rng.range(9, 11.5), dest.tz), where: hotelAt, label, scenario: `${scen}:hotel`, amount: hotelTotal, receipt: t.work ? 0.95 : 0.5, items: [{ name: `Room, ${t.nights} night${t.nights > 1 ? "s" : ""}`, quantity: t.nights, price: Math.round(nightly * t.nights * 100) / 100 }, { name: "Occupancy tax", quantity: 1, price: Math.round(nightly * t.nights * 0.15 * 100) / 100 }] });
    charge({ emp, m: CHAINS.uber, city: dest, ts: at(end, rng.range(14, 16), dest.tz), where: hotelAt, label, scenario: `${scen}:to-airport`, amount: rng.money(30, 70) });
    charge({ emp, m: CHAINS.uber, city: home, ts: at(end, rng.range(20, 22.5), home.tz), where: ap, label, scenario: `${scen}:home-ride`, amount: rng.money(35, 75) });
  }

  // ---- offsites: one per office, organizer (ops/exec) pays ----
  const offsiteDay = (k: number) => {
    let d = addDays(first, 25 + k * 17);
    while (dow(d) !== 4) d = addDays(d, 1);
    return d;
  };
  company.offices.forEach((ck, k) => {
    const city = CITIES[ck];
    const team = employees.filter((e) => e.office.city === city.name);
    const organizer = team.find((e) => e.role === "ops" || e.role === "exec") ?? team[0];
    const d = offsiteDay(k);
    const venue = jitter(rng, city.lat, city.lng, 4);
    for (const e of team) {
      if (isAway(e, d)) continue;
      event({ employeeId: e.id, title: `${city.name} team offsite`, kind: "offsite", start: at(d, 10, city.tz), end: at(d, 21, city.tz), location: { ...venue, label: `${city.name} offsite venue` } });
    }
    charge({ emp: organizer, m: CHAINS.wework, city, ts: at(d, 9.5, city.tz), where: venue, label: "work", scenario: "offsite:venue", amount: rng.money(650, 1200), receipt: 1, items: [{ name: "Event space, full day", quantity: 1, price: 900 }] });
    const lunch = rng.pick(LOCAL.casual);
    charge({ emp: organizer, m: lunch, city, ts: at(d, 12.8, city.tz), where: venue, label: "work", scenario: "offsite:lunch", amount: rng.money(260, 480), receipt: 1 });
    const dinner = rng.pick(LOCAL.fancy);
    charge({ emp: organizer, m: dinner, city, ts: at(d, 20.6, city.tz), where: jitter(rng, venue.lat, venue.lng, 1), label: "work", scenario: "offsite:dinner", amount: rng.money(900, 1800), receipt: 1 });
    markAway(organizer, d, 0); // organizer's routine that day is the offsite
  });

  // ---- monthly subscriptions ----
  for (const emp of employees) {
    const city = CITIES[homeKey(emp)];
    const subs: [Merchant, Label][] = [];
    if (rng.chance(0.75)) subs.push([CHAINS.netflix, "personal"]);
    if (rng.chance(0.6)) subs.push([CHAINS.spotify, "personal"]);
    if (rng.chance(0.3)) subs.push([CHAINS.equinox, "personal"]);
    for (const s of ROLE_PROFILE[emp.role].saas) {
      subs.push([{ name: s.split(/[ ,*]/)[0].replace(/\W/g, ""), card: "Computer Software Stores", descriptors: [s], amount: [12, 99] }, "work"]);
    }
    for (const [m, label] of subs) {
      const dom = rng.int(1, 28);
      const amount = rng.money(m.amount[0], m.amount[1]);
      for (let d = first; d <= last; d = addDays(d, 1)) {
        if (d.getUTCDate() !== dom) continue;
        charge({ emp, m, city, ts: at(d, rng.range(2, 6), city.tz), where: { lat: 37.3861, lng: -122.0839 }, label, scenario: `subscription:${label}`, amount, receipt: label === "work" ? 0.9 : 0.4 });
      }
    }
  }

  // ---- daily routine ----
  for (const emp of employees) {
    const city = CITIES[homeKey(emp)];
    const prof = ROLE_PROFILE[emp.role];
    const office = { lat: emp.office.lat, lng: emp.office.lng };
    const nearOffice = () => jitter(rng, office.lat, office.lng, 0.6);
    const nearHome = () => jitter(rng, emp.home.lat, emp.home.lng, 1.2);
    const lateWorker = emp.role === "engineer" || emp.role === "ops" || emp.role === "product";

    for (let d = first; d <= last; d = addDays(d, 1)) {
      if (isAway(emp, d)) continue;
      const wd = dow(d);
      const workday = emp.workHours.days.includes(wd);
      const { start, end } = emp.workHours;
      const C = (m: Merchant, hour: number, where: { lat: number; lng: number }, label: Label, scenario: string, extra: Partial<ChargeArgs> = {}) =>
        charge({ emp, m, city, ts: at(d, hour, city.tz), where, label, scenario, ...extra });

      if (workday) {
        // commute
        if (rng.chance(0.12)) C(rng.pick([CHAINS.uber, CHAINS.lyft]), start - rng.range(0.2, 0.7), emp.home, "personal", "commute-ride", { amount: rng.money(14, 38) });
        // coffee: usually personal; sometimes a client coffee on the calendar
        if (rng.chance(0.55)) {
          const m = rng.pick(LOCAL.coffee);
          const clientCoffee = rng.chance(prof.clientMealsPerWeek / 12);
          const h = clientCoffee ? rng.range(start + 0.5, 11) : start - rng.range(0, 0.4);
          const where = clientCoffee ? jitter(rng, office.lat, office.lng, 1.5) : nearOffice();
          if (clientCoffee) event({ employeeId: emp.id, title: `Coffee w/ ${rng.pick(CLIENTS)}`, kind: "meeting", start: at(d, h - 0.2, city.tz), end: at(d, h + 0.8, city.tz), location: { ...where, label: m.name } });
          C(m, h, where, clientCoffee ? "work" : "personal", clientCoffee ? "client-coffee" : "coffee", clientCoffee ? { amount: rng.money(9, 22) } : {});
        }
        // client lunch/dinner (before regular lunch so they never overlap)
        let clientLunch = false;
        if (rng.chance(prof.clientMealsPerWeek / 5)) {
          const dinner = rng.chance(0.65);
          clientLunch = !dinner;
          const m = dinner ? rng.pick(LOCAL.fancy) : rng.pick([...LOCAL.fancy, ...LOCAL.casual]);
          const where = jitter(rng, office.lat, office.lng, 2.5);
          const h = dinner ? rng.range(18.5, 19.75) : rng.range(12, 12.75);
          const client = rng.pick(CLIENTS);
          event({ employeeId: emp.id, title: `${dinner ? "Dinner" : "Lunch"} w/ ${client}`, kind: "client_dinner", start: at(d, h, city.tz), end: at(d, h + (dinner ? 2 : 1.25), city.tz), location: { ...where, label: m.name } });
          C(m, h + (dinner ? rng.range(1.4, 2.1) : rng.range(0.9, 1.3)), where, "work", dinner ? "client-dinner" : "client-lunch", { receipt: 0.9 });
          if (dinner && rng.chance(0.45)) C(rng.pick([CHAINS.uber, CHAINS.lyft]), h + rng.range(2.1, 2.5), where, "work", "client-dinner:ride-home", { amount: rng.money(18, 52) });
        }
        // lunch: personal, unless a team/candidate lunch is on the calendar
        if (!clientLunch && rng.chance(0.6)) {
          const teamLunch = rng.chance(0.06);
          const m = teamLunch ? rng.pick(LOCAL.casual) : rng.pick(LOCAL.lunch);
          const where = nearOffice();
          const h = rng.range(12, 13.5);
          if (teamLunch) event({ employeeId: emp.id, title: rng.pick(["Lunch w/ candidate", "Team lunch", "Lunch w/ new hire"]), kind: "meeting", start: at(d, h - 0.6, city.tz), end: at(d, h + 0.4, city.tz), location: { ...where, label: m.name } });
          C(m, h, where, teamLunch ? "work" : "personal", teamLunch ? "team-lunch" : "lunch", teamLunch ? { amount: rng.money(55, 160) } : {});
        }
        // working late: dinner delivered to the office + ride home
        if (lateWorker && rng.chance(0.07)) {
          C(rng.pick([CHAINS.doordash, CHAINS.ubereats]), rng.range(19.5, 20.5), office, "work", "late-night:dinner");
          C(rng.pick([CHAINS.uber, CHAINS.lyft]), rng.range(21.5, 23.5), office, "work", "late-night:ride-home", { amount: rng.money(18, 45) });
        }
        // office errands
        if (rng.chance(0.03)) C(CHAINS.staples, rng.range(start + 1, end - 1), nearOffice(), "work", "office-supplies", { receipt: 0.9 });
        if (rng.chance(0.015)) C(CHAINS.fedex, rng.range(start + 1, end - 1), nearOffice(), "work", "shipping");
        // pharmacy near the office: mostly personal, sometimes mixed
        if (rng.chance(0.05)) {
          const b = basket(PHARMACY_ITEMS, 0.25);
          C(rng.pick([CHAINS.cvs, CHAINS.walgreens]), rng.range(start + 1, end), nearOffice(), b.label, "pharmacy:office", { amount: b.amount, items: b.items, receipt: 0.35 });
        }
        // evening, personal
        if (rng.chance(0.2)) C(rng.pick([CHAINS.wholefoods, CHAINS.traderjoes]), end + rng.range(0.3, 1.5), nearHome(), "personal", "groceries");
        if (rng.chance(0.12)) C(rng.pick([CHAINS.doordash, CHAINS.ubereats]), rng.range(19, 21.5), emp.home, "personal", "delivery:home");
        if (rng.chance(0.05)) C(rng.pick(LOCAL.bar), rng.range(18, 22), jitter(rng, office.lat, office.lng, 3), "personal", "bar");
        if (rng.chance(0.025)) C(rng.pick([CHAINS.uber, CHAINS.lyft]), rng.range(22.5, 23.95), jitter(rng, office.lat, office.lng, 4), "personal", "late-ride:social", { amount: rng.money(16, 48) });
      } else {
        // weekend, all personal
        if (rng.chance(0.35)) C(rng.pick([...LOCAL.casual, ...LOCAL.coffee]), rng.range(10, 13), nearHome(), "personal", "weekend:brunch");
        if (rng.chance(0.4)) C(rng.pick([CHAINS.wholefoods, CHAINS.traderjoes, CHAINS.target]), rng.range(11, 17), nearHome(), "personal", "weekend:groceries");
        if (rng.chance(0.12)) C(CHAINS.uniqlo, rng.range(13, 18), jitter(rng, city.lat, city.lng, 3), "personal", "weekend:shopping");
        if (rng.chance(0.15)) C(rng.pick(LOCAL.bar), rng.range(19, 23.5), jitter(rng, city.lat, city.lng, 4), "personal", "weekend:bar");
        if (rng.chance(0.15)) C(rng.pick([CHAINS.uber, CHAINS.lyft]), rng.range(19, 23.9), jitter(rng, city.lat, city.lng, 5), "personal", "weekend:ride");
        if (rng.chance(0.08)) C(CHAINS.shell, rng.range(9, 18), nearHome(), "personal", "weekend:gas");
        if (rng.chance(0.18)) C(rng.pick(LOCAL.fancy), rng.range(20, 22), jitter(rng, city.lat, city.lng, 3), "personal", "weekend:date-night", { receipt: 0.15 });
      }
      // online orders any day: mixed baskets
      if (rng.chance(0.07)) {
        const b = basket(AMAZON_ITEMS, emp.role === "ops" || emp.role === "exec" ? 0.45 : 0.2);
        C(CHAINS.amazon, rng.range(8, 23), emp.home, b.label, "amazon", { amount: b.amount, items: b.items, receipt: 0.7 });
      }
    }
  }

  transactions.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  // stable ids in time order
  const remap = new Map<string, string>();
  transactions.forEach((t, i) => {
    const id = `dtx_${String(i + 1).padStart(5, "0")}`;
    remap.set(t.id, id);
    t.id = id;
  });
  for (const r of receipts) {
    r.transactionId = remap.get(r.transactionId) ?? r.transactionId;
    r.id = `rcpt_${r.transactionId.slice(4)}`;
  }

  // ---- feedback: ~25% of ambiguous charges got a Y/N text, 2% answered "wrong" ----
  const AMBIGUOUS = /^(commute-ride|coffee|client-coffee|lunch|team-lunch|late-night|late-ride|delivery|amazon|pharmacy|client-dinner:ride|trip:.*ride|vacation:.*ride|bar|groceries)/;
  const feedback: DsFeedback[] = [];
  for (const t of transactions) {
    if (!AMBIGUOUS.test(t.scenario) || !rng.chance(0.25)) continue;
    const noisy = rng.chance(0.02);
    const work = (t.label === "work") !== noisy;
    feedback.push({
      transactionId: t.id,
      employeeId: t.employeeId,
      merchant: t.merchant,
      amount: t.amount,
      answer: work ? "Y" : "N",
      channel: "sms",
      createdAt: new Date(new Date(t.timestamp).getTime() + rng.int(5, 120) * 60000).toISOString(),
      noisy,
    });
  }

  // ---- merchant catalog for the vector index ----
  const merchants = new Map<string, DsMerchant>();
  for (const t of transactions) {
    const m = merchants.get(t.merchantName) ?? { name: t.merchantName, category: t.category, descriptors: [] };
    if (m.descriptors.length < 12 && !m.descriptors.includes(t.merchant)) m.descriptors.push(t.merchant);
    merchants.set(t.merchantName, m);
  }

  calendar.sort((a, b) => a.start.localeCompare(b.start));
  return { company, employees, transactions, receipts, calendar, feedback, merchants: [...merchants.values()] };
}

export function summarize(ds: Dataset) {
  const by = <T>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((acc, x) => ((acc[f(x)] = (acc[f(x)] ?? 0) + 1), acc), {});
  return {
    employees: ds.employees.length,
    byOffice: by(ds.employees, (e) => e.office.city),
    transactions: ds.transactions.length,
    labels: by(ds.transactions, (t) => t.label),
    receipts: ds.receipts.length,
    mixedReceipts: ds.receipts.filter((r) => r.mixed).length,
    alcoholReceipts: ds.receipts.filter((r) => r.hasAlcohol).length,
    calendar: by(ds.calendar, (e) => e.kind),
    feedback: ds.feedback.length,
    noisyFeedback: ds.feedback.filter((f) => f.noisy).length,
    merchants: ds.merchants.length,
    range: [ds.transactions[0]?.timestamp, ds.transactions.at(-1)?.timestamp],
  };
}
