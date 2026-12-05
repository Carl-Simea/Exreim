import { distanceKm, localTime, merchantsMatch } from "./geo";
import type { ScoringContext, SignalResult, Transaction } from "./types";

export const WEIGHTS = {
  calendar: 0.35,
  trip: 0.2,
  office: 0.15,
  merchantType: 0.1,
  feedback: 0.1,
  receipt: 0.1,
} as const;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const clamp = (n: number) => Math.max(0, Math.min(1, n));

// date-only strings ("2026-12-10") mean the whole day, so end is exclusive next midnight
function rangeMs(start: string, end: string): [number, number] {
  const s = new Date(start).getTime();
  let e = new Date(end).getTime();
  if (!end.includes("T")) e += DAY;
  return [s, e];
}

// 1. calendar: charge lands during (or 1h around) a meeting
export function calendarSignal(tx: Transaction, ctx: ScoringContext): SignalResult {
  const t = new Date(tx.timestamp).getTime();
  let best = 0;
  let note: string | undefined;
  for (const ev of ctx.calendarEvents ?? []) {
    const [s, e] = rangeMs(ev.start, ev.end);
    if (t < s - HOUR || t > e + HOUR) continue;
    let v = 1;
    if (ev.lat != null && ev.lng != null) {
      const km = distanceKm(tx.lat, tx.lng, ev.lat, ev.lng);
      if (km > 5) v = 0.5; // right time, wrong place
    }
    if (v > best) {
      best = v;
      note = `during "${ev.title}"`;
    }
  }
  return { key: "calendar", value: best, weight: WEIGHTS.calendar, note };
}

// 2. work trip: charge falls inside trip dates
export function tripSignal(tx: Transaction, ctx: ScoringContext): SignalResult {
  const t = new Date(tx.timestamp).getTime();
  for (const trip of ctx.trips ?? []) {
    const [s, e] = rangeMs(trip.start, trip.end);
    if (t >= s && t < e) {
      return {
        key: "trip",
        value: 1,
        weight: WEIGHTS.trip,
        note: trip.city ? `on work trip to ${trip.city}` : "on a work trip",
      };
    }
  }
  return { key: "trip", value: 0, weight: WEIGHTS.trip };
}

// 3. near office during work hours
export function officeSignal(tx: Transaction, ctx: ScoringContext): SignalResult {
  const o = ctx.office;
  if (!o) return { key: "office", value: 0, weight: WEIGHTS.office };
  const { hour, day } = localTime(tx.timestamp, o.timeZone);
  const days = o.workHours.days ?? [1, 2, 3, 4, 5];
  const inHours = days.includes(day) && hour >= o.workHours.start && hour < o.workHours.end;
  if (!inHours) return { key: "office", value: 0, weight: WEIGHTS.office };
  const km = distanceKm(tx.lat, tx.lng, o.lat, o.lng);
  const value = km <= 1 ? 1 : km <= 3 ? 0.5 : 0;
  return {
    key: "office",
    value,
    weight: WEIGHTS.office,
    note: value > 0 ? `${km.toFixed(1)}km from office during work hours` : undefined,
  };
}

// 4. merchant type, by category (falls back to merchant name keywords)
// order matters: first match wins, personal buckets go before meals so "Whole Foods" != food
const CATEGORY_SCORES: [RegExp, number][] = [
  [/\b(airlines?|flights?|airfare|hotels?|lodging|rideshare|uber|lyft|taxi|car rental|rail|trains?|parking|tolls?)\b/, 1],
  [/\b(conference|software|saas|cloud|office|supplies|coworking|shipping|printing|telecom|advertising)\b/, 1],
  [/\b(grocer(y|ies)|supermarket|entertainment|streaming|clothing|apparel|gym|fitness|beauty|salon|liquor|bars?|gaming|toys?|pets?|pharmacy)\b/, 0],
  [/\b(restaurants?|meals?|dining|food|coffee|cafe|catering|lunch|dinner)\b/, 0.5],
  [/\b(gas|fuel)\b/, 0.4],
];

function categoryScore(text: string): number | null {
  for (const [re, v] of CATEGORY_SCORES) if (re.test(text)) return v;
  return null;
}

export function merchantTypeSignal(tx: Transaction): SignalResult {
  // trust the category first, only fall back to merchant name keywords
  // "office_supplies" -> "office supplies" so \b word boundaries match snake_case categories
  const norm = (x: string) => x.toLowerCase().replace(/[_-]+/g, " ");
  const v = categoryScore(norm(tx.category)) ?? categoryScore(norm(tx.merchant));
  if (v == null) return { key: "merchantType", value: 0.3, weight: WEIGHTS.merchantType };
  return {
    key: "merchantType",
    value: v,
    weight: WEIGHTS.merchantType,
    note: v >= 0.5 ? `${tx.category} is a usual work expense` : `${tx.category} is usually personal`,
  };
}

// 5. past Y/N answers for this merchant. no history = neutral 0.5
const YES = /^(y|yes|work|true|1)$/i;
const NO = /^(n|no|personal|false|0)$/i;

export function feedbackSignal(tx: Transaction, ctx: ScoringContext): SignalResult {
  let yes = 0;
  let no = 0;
  for (const f of ctx.feedback ?? []) {
    if (!merchantsMatch(f.merchant, tx.merchant)) continue;
    const a = String(f.answer).trim();
    if (YES.test(a)) yes++;
    else if (NO.test(a)) no++;
  }
  const total = yes + no;
  if (total === 0) return { key: "feedback", value: 0.5, weight: WEIGHTS.feedback };
  return {
    key: "feedback",
    value: yes / total,
    weight: WEIGHTS.feedback,
    note: `you marked ${tx.merchant} as work ${yes}/${total} times before`,
  };
}

// 6. email receipt for the same merchant (+ amount/date if we have them)
export function receiptSignal(tx: Transaction, ctx: ScoringContext): SignalResult {
  const t = new Date(tx.timestamp).getTime();
  let best = 0;
  for (const r of ctx.receipts ?? []) {
    if (!merchantsMatch(r.merchant, tx.merchant)) continue;
    let v = 0.5;
    const amountOk = r.amount == null || Math.abs(r.amount - tx.amount) <= Math.max(0.01, tx.amount * 0.02);
    const dateOk = !r.timestamp || Math.abs(new Date(r.timestamp).getTime() - t) <= 3 * DAY;
    if (!amountOk || !dateOk) continue;
    if (r.amount != null) v = 1;
    best = Math.max(best, v);
  }
  return {
    key: "receipt",
    value: clamp(best),
    weight: WEIGHTS.receipt,
    note: best > 0 ? "matching receipt found in email" : undefined,
  };
}

export function allSignals(tx: Transaction, ctx: ScoringContext): SignalResult[] {
  return [
    calendarSignal(tx, ctx),
    tripSignal(tx, ctx),
    officeSignal(tx, ctx),
    merchantTypeSignal(tx),
    feedbackSignal(tx, ctx),
    receiptSignal(tx, ctx),
  ];
}
