/**
 * Runs the engine over a series of charges in time order, carrying the running
 * state the rules need: daily totals, per-category daily spend, trips and trip totals.
 * Used by the backtest page and by checkPolicy() for live charges. Pure.
 */
import { cityAt } from "./cities";
import { evaluate, localDay, round } from "./engine";
import type { CityKey, LineItem, MarketPrice, PerDiemRates, PolicyContext, PolicyResult, PolicyRules, PolicyTx } from "./types";

export type LedgerTx = PolicyTx & { id: string; employeeId: string; timestamp: string };

export type EmployeeInfo = { homeCity: CityKey | null; timezone: string };

export type LedgerRow<T extends LedgerTx = LedgerTx> = {
  tx: T;
  result: PolicyResult;
  ctx: PolicyContext;
  items?: LineItem[];
  /** "2026-11-17" style id of the trip this charge belongs to */
  tripId: string | null;
};

export type LedgerOptions<T extends LedgerTx> = {
  rules: PolicyRules;
  employees?: Record<string, EmployeeInfo>;
  /** line items for a charge (a parsed or simulated receipt), if any */
  itemsFor?: (tx: T) => LineItem[] | undefined;
  /** charges that go through policy; others still count for trip detection. Default: all */
  include?: (tx: T) => boolean;
  /** live per diem rates (Nimble), else the hardcoded table */
  perDiemRates?: PerDiemRates;
  /** market price for hotels/flights (Nimble or the estimate model), for the fairness check */
  marketFor?: (tx: T, items: LineItem[] | undefined, ctx: PolicyContext) => MarketPrice | null | undefined;
};

const DEFAULT_EMP: EmployeeInfo = { homeCity: "nyc", timezone: "America/New_York" };

type TripInfo = { id: string; city: CityKey; day: PolicyContext["tripDay"]; nights: number };

/**
 * Trip = run of consecutive local days on which the employee has a charge in a
 * known city other than home. Every charge on those days belongs to the trip
 * (the 5am Uber to the airport counts).
 */
export function detectTrips<T extends LedgerTx>(txs: T[], emp: EmployeeInfo): Map<string, TripInfo> {
  const awayCityByDay = new Map<string, Map<CityKey, number>>();
  for (const t of txs) {
    const city = cityAt(t.lat, t.lng);
    if (!city || !emp.homeCity || city === emp.homeCity) continue;
    const day = localDay(t.timestamp, emp.timezone);
    const counts = awayCityByDay.get(day) ?? new Map<CityKey, number>();
    counts.set(city, (counts.get(city) ?? 0) + 1);
    awayCityByDay.set(day, counts);
  }
  const days = [...awayCityByDay.keys()].sort();
  const byDay = new Map<string, TripInfo>();
  let run: string[] = [];
  const flush = () => {
    if (!run.length) return;
    const counts = new Map<CityKey, number>();
    for (const d of run) for (const [c, n] of awayCityByDay.get(d)!) counts.set(c, (counts.get(c) ?? 0) + n);
    const city = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const nights = Math.max(1, run.length - 1);
    run.forEach((d, i) => {
      const day: TripInfo["day"] = run.length === 1 ? "single" : i === 0 ? "first" : i === run.length - 1 ? "last" : "middle";
      byDay.set(d, { id: run[0], city, day, nights });
    });
    run = [];
  };
  for (const d of days) {
    const prev = run[run.length - 1];
    if (prev && dayDiff(prev, d) !== 1) flush();
    run.push(d);
  }
  flush();
  return byDay;
}

function dayDiff(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function runLedger<T extends LedgerTx>(txs: T[], opts: LedgerOptions<T>): LedgerRow<T>[] {
  const sorted = [...txs].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const byEmp = new Map<string, T[]>();
  for (const t of sorted) byEmp.set(t.employeeId, [...(byEmp.get(t.employeeId) ?? []), t]);

  const trips = new Map<string, Map<string, TripInfo>>();
  for (const [emp, list] of byEmp) trips.set(emp, detectTrips(list, opts.employees?.[emp] ?? DEFAULT_EMP));

  const spentDay = new Map<string, number>();
  const spentDayCat = new Map<string, Record<string, number>>();
  const spentTrip = new Map<string, number>();
  const rows: LedgerRow<T>[] = [];

  for (const tx of sorted) {
    if (opts.include && !opts.include(tx)) continue;
    const emp = opts.employees?.[tx.employeeId] ?? DEFAULT_EMP;
    const day = localDay(tx.timestamp, emp.timezone);
    const trip = trips.get(tx.employeeId)?.get(day) ?? null;
    const dayKey = `${tx.employeeId}|${day}`;
    const tripKey = trip ? `${tx.employeeId}|${trip.id}` : null;
    const items = opts.itemsFor?.(tx);

    const ctx: PolicyContext = {
      timezone: emp.timezone,
      homeCity: emp.homeCity,
      city: cityAt(tx.lat, tx.lng),
      onTrip: Boolean(trip),
      tripCity: trip?.city ?? null,
      tripDay: trip?.day,
      tripNights: trip?.nights,
      spentToday: spentDay.get(dayKey) ?? 0,
      spentTodayByCategory: { ...(spentDayCat.get(dayKey) ?? {}) },
      tripSpent: tripKey ? spentTrip.get(tripKey) ?? 0 : 0,
      perDiemRates: opts.perDiemRates,
    };
    const market = opts.marketFor?.(tx, items, ctx);
    if (market) ctx.market = market;
    const result = evaluate(tx, items, opts.rules, ctx);
    rows.push({ tx, result, ctx, items, tripId: trip?.id ?? null });

    if (result.allowed) {
      const amt = result.approvedAmount;
      spentDay.set(dayKey, round((spentDay.get(dayKey) ?? 0) + amt));
      if (result.category) {
        const cat = spentDayCat.get(dayKey) ?? {};
        cat[result.category] = round((cat[result.category] ?? 0) + amt);
        spentDayCat.set(dayKey, cat);
      }
      if (tripKey) spentTrip.set(tripKey, round((spentTrip.get(tripKey) ?? 0) + amt));
    }
  }
  return rows;
}

export type BacktestSummary = {
  count: number;
  charged: number;
  paid: number;
  approved: { count: number; amount: number };
  partial: { count: number; amount: number; trimmed: number };
  flagged: { count: number; amount: number };
  rejected: { count: number; amount: number };
  byCategory: { name: string; count: number; charged: number; paid: number }[];
  topReasons: { reason: string; count: number; amount: number }[];
};

export function summarize(rows: LedgerRow[]): BacktestSummary {
  const s: BacktestSummary = {
    count: rows.length,
    charged: 0,
    paid: 0,
    approved: { count: 0, amount: 0 },
    partial: { count: 0, amount: 0, trimmed: 0 },
    flagged: { count: 0, amount: 0 },
    rejected: { count: 0, amount: 0 },
    byCategory: [],
    topReasons: [],
  };
  const cats = new Map<string, BacktestSummary["byCategory"][number]>();
  const reasons = new Map<string, { count: number; amount: number }>();

  for (const { result: r } of rows) {
    s.charged += r.amount;
    if (r.allowed) s.paid += r.approvedAmount;
    if (r.status === "approved") {
      s.approved.count++;
      s.approved.amount += r.approvedAmount;
    } else if (r.status === "partial") {
      s.partial.count++;
      s.partial.amount += r.approvedAmount;
      s.partial.trimmed += r.amount - r.approvedAmount;
    } else if (r.status === "flagged") {
      s.flagged.count++;
      s.flagged.amount += r.amount;
    } else {
      s.rejected.count++;
      s.rejected.amount += r.amount;
    }
    const name = r.category ?? "not covered";
    const c = cats.get(name) ?? { name, count: 0, charged: 0, paid: 0 };
    c.count++;
    c.charged += r.amount;
    if (r.allowed) c.paid += r.approvedAmount;
    cats.set(name, c);

    const why = r.status === "flagged" ? r.flags.map((f) => ({ reason: f, amount: 0 })) : r.excluded.map((e) => ({ reason: reasonBucket(e.reason), amount: e.amount }));
    for (const w of why) {
      const x = reasons.get(w.reason) ?? { count: 0, amount: 0 };
      x.count++;
      x.amount += w.amount;
      reasons.set(w.reason, x);
    }
  }

  s.charged = round(s.charged);
  s.paid = round(s.paid);
  for (const k of ["approved", "partial", "flagged", "rejected"] as const) s[k].amount = round(s[k].amount);
  s.partial.trimmed = round(s.partial.trimmed);
  s.byCategory = [...cats.values()].map((c) => ({ ...c, charged: round(c.charged), paid: round(c.paid) })).sort((a, b) => b.charged - a.charged);
  s.topReasons = [...reasons.entries()]
    .map(([reason, v]) => ({ reason, count: v.count, amount: round(v.amount) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  return s;
}

/** Collapse "$12.40 over" style detail so similar reasons group together. */
function reasonBucket(reason: string): string {
  return reason.replace(/ × \d+ nights/, "").replace(/ \(75% on travel days\)/, "");
}
