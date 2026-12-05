import { distanceKm, formatClock, formatMiles, localTime, merchantsMatch } from "./geo";
import { categoryWorkScore, cleanDescriptor } from "./merchant";
import { feedbackStats } from "./memory";
import { AWAY_KM, describeTrip, inferTrips, matchTrip } from "./trips";
import { recurringSignal, roleSignal, shippingSignal } from "./signals2";
import { listItems, readItems, type ItemRead } from "./items";
import type { MerchantInfo, ScoringConfig, ScoringContext, SignalResult, Transaction, Trip } from "./types";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// starting point from the phase 1 spec. DEFAULT_CONFIG in config.ts holds the tuned values.
export const SPEC_WEIGHTS = {
  calendar: 0.35,
  trip: 0.2,
  office: 0.15,
  merchantType: 0.1,
  feedback: 0.1,
  receipt: 0.1,
  // phase 3; only count when they have data (otherwise left out of the average)
  shipping: 0.1,
  recurring: 0.1,
  role: 0.1,
} as const;

const TRAVEL_EVENT = /\b(flight|fly|train to|amtrak)\b|\b[A-Z]{2} ?\d{2,4}\b.*->/i;
const GROUND = new Set(["rideshare", "taxi", "parking", "transit"]);
// what kind of food stop a calendar title implies; a coffee meeting doesn't explain a salad lunch
const FOOD = new Set(["coffee", "restaurant", "fast food", "bars", "food delivery", "bakery"]);
const MEAL_FITS: [RegExp, Set<string>][] = [
  [/\bcoffee\b/i, new Set(["coffee", "bakery"])],
  [/\b(drinks|happy hour)\b/i, new Set(["bars", "restaurant"])],
  [/\b(lunch|dinner|breakfast|brunch)\b/i, new Set(["restaurant", "fast food", "bars", "coffee", "bakery"])],
];
/** false when the event names a kind of meal and this food charge is a different kind */
export function mealFits(title: string, category: string): boolean {
  if (!FOOD.has(category)) return true;
  for (const [re, cats] of MEAL_FITS) if (re.test(title)) return cats.has(category);
  return true;
}
const MEAL_OR_CLIENT = /\b(lunch|dinner|breakfast|brunch|coffee|drinks|happy hour|client|customer|prospect|offsite|conference|summit|team)\b/i;

function rangeMs(start: string, end: string): [number, number] {
  const s = new Date(start).getTime();
  let e = new Date(end).getTime();
  if (!end.includes("T")) e += DAY;
  return [s, e];
}

const placeWord = (m: MerchantInfo) =>
  m.category === "restaurant" || m.category === "fast food" ? "the restaurant" : m.category === "coffee" ? "the cafe" : m.category === "hotel" ? "the hotel" : m.name;

// 1. calendar
export function calendarSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  if (isOnline(m)) return { key: "calendar", value: 0, weight: cfg.weights.calendar, applicable: false };
  const t = new Date(tx.timestamp).getTime();
  let best: SignalResult = { key: "calendar", value: 0, weight: cfg.weights.calendar };
  for (const ev of ctx.calendarEvents ?? []) {
    const [s, e] = rangeMs(ev.start, ev.end);
    const isFlight = TRAVEL_EVENT.test(ev.title);
    const ground = GROUND.has(m.category);
    if (isFlight && !ground && m.category !== "airline") continue; // a flight block doesn't explain a sandwich
    const before = isFlight && ground ? 3 * HOUR : HOUR;
    if (t < s - before || t > e + HOUR) continue;
    if (!mealFits(ev.title, m.category)) continue;
    // delivery comes to you; it can't be the dinner you were out at
    if (m.category === "food delivery" && ev.lat != null && MEAL_OR_CLIENT.test(ev.title)) continue;
    let v: number;
    let detail: string;
    if (ev.lat != null && ev.lng != null) {
      const km = distanceKm(tx.lat, tx.lng, ev.lat, ev.lng);
      if (km <= 2) {
        v = 1;
        detail = `matched '${ev.title}' on your calendar, ${formatMiles(km)} from ${placeWord(m)}`;
      } else if (km <= 10) {
        v = 0.6;
        detail = `'${ev.title}' was on your calendar ${formatMiles(km)} away`;
      } else {
        v = 0.2;
        detail = `'${ev.title}' was on your calendar but ${formatMiles(km)} away`;
      }
    } else if (isFlight) {
      v = 0.9;
      detail = m.category === "airline" ? `matched '${ev.title}' on your calendar` : `ride to catch '${ev.title}' on your calendar`;
    } else if (MEAL_OR_CLIENT.test(ev.title)) {
      v = 0.8;
      detail = `matched '${ev.title}' on your calendar`;
    } else {
      v = 0.4; // generic meeting with no place: weak
      detail = `you had '${ev.title}' on your calendar at the time`;
    }
    if (v > best.value) best = { key: "calendar", value: v, weight: cfg.weights.calendar, note: `during "${ev.title}"`, detail, ref: ev.title };
  }
  return best;
}

// 2. work trip (explicit trips + inferred from calendar/flights/hotels)
export function tripSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig, trips?: Trip[]): SignalResult {
  // a Netflix bill during a trip says nothing about the trip
  if (isOnline(m)) return { key: "trip", value: 0, weight: cfg.weights.trip, applicable: false };
  const all = trips ?? [...(ctx.trips ?? []), ...inferTrips(ctx)];
  const hit = matchTrip(tx, all, m.category, ctx.office);
  if (!hit) return { key: "trip", value: 0, weight: cfg.weights.trip };
  const confirmed = hit.trip.confirmed !== false;
  const label = describeTrip(hit.trip, ctx.office?.timeZone);
  const value = confirmed ? 1 : cfg.unconfirmedTripValue;
  const detail = !confirmed
    ? `looks like travel (${label.replace(/ trip /, " ")}) but no work meetings there`
    : hit.how === "flight"
      ? `flight for your ${label}`
      : hit.how === "transfer"
        ? `airport ride for your ${label}`
        : `during your ${label}`;
  return { key: "trip", value, weight: cfg.weights.trip, note: confirmed ? `on ${label}` : `possible trip: ${label}`, detail, ref: hit.trip.id };
}

// online purchases: the card location is just the billing address, so "near the office" means nothing
export const ONLINE_CATEGORIES = new Set(["marketplace", "software", "streaming", "digital", "gaming", "food delivery"]);
/** bought online: where the card says it happened is just the billing address */
export const isOnline = (m: MerchantInfo) => ONLINE_CATEGORIES.has(m.category) && m.category !== "food delivery";

// 3. near office during work hours
export function officeSignal(tx: Transaction, ctx: ScoringContext, cfg: ScoringConfig, m?: MerchantInfo): SignalResult {
  const o = ctx.office;
  const w = cfg.weights.office;
  if (!o) return { key: "office", value: 0, weight: w };
  if (m && isOnline(m)) return { key: "office", value: 0, weight: w, applicable: false };
  const awayKm = distanceKm(tx.lat, tx.lng, o.lat, o.lng);
  // out of town: being away from the office says nothing, so drop this signal from the score
  if (awayKm >= AWAY_KM) return { key: "office", value: 0, weight: w, applicable: false, note: undefined };
  const { hour, day } = localTime(tx.timestamp, o.timeZone);
  const days = o.workHours.days ?? [1, 2, 3, 4, 5];
  const clock = formatClock(tx.timestamp, o.timeZone);
  const dayName = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day];
  if (!days.includes(day)) return { key: "office", value: 0, weight: w, detail: `it was a ${dayName === "Sat" || dayName === "Sun" ? "weekend" : "day off"} (${dayName} ${clock})` };
  if (hour < o.workHours.start || hour >= o.workHours.end) return { key: "office", value: 0, weight: w, detail: `it was after hours (${clock})` };
  const km = distanceKm(tx.lat, tx.lng, o.lat, o.lng);
  const value = km <= 1 ? 1 : km <= 3 ? 0.5 : 0;
  if (value === 0) return { key: "office", value, weight: w, detail: km < 80 ? `${formatMiles(km)} from the office` : undefined };
  return {
    key: "office",
    value,
    weight: w,
    note: `${formatMiles(km)} from office during work hours`,
    detail: `${formatMiles(km)} from the office at ${clock} on a ${dayName}`,
  };
}

// 4. merchant type
export function merchantTypeSignal(m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const v = categoryWorkScore(m.category);
  const cat = m.category === "unknown" ? null : m.category;
  return {
    key: "merchantType",
    value: v,
    weight: cfg.weights.merchantType,
    note: cat ? `${m.name} (${cat})` : undefined,
    detail: !cat ? undefined : v >= 0.7 ? `${cat} ${cat.endsWith("s") ? "are" : "is"} usually a work expense` : v <= 0.2 ? `${cat} ${cat.endsWith("s") ? "are" : "is"} usually personal` : undefined,
  };
}

// 5. past answers, this employee + this merchant, recent ones count more
export function feedbackSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const st = feedbackStats(ctx.feedback ?? [], m.name, {
    employeeId: tx.employeeId,
    now: ctx.now ?? tx.timestamp,
    halfLifeDays: cfg.halfLifeDays,
    learnAfter: cfg.learnAfter,
    aliases: [cleanDescriptor(tx.merchant), tx.merchant],
    amount: tx.amount,
  });
  const w = cfg.weights.feedback;
  if (st.value === null) return { key: "feedback", value: cfg.neutralFeedback, weight: w };
  const n = st.yes + st.no;
  const detail =
    st.yes && !st.no
      ? `you've marked ${m.name} as work ${st.yes === 1 ? "once" : `${st.yes} times`} before`
      : st.no && !st.yes
        ? `you've marked ${m.name} as personal ${st.no === 1 ? "once" : `${st.no} times`} before`
        : `you've marked ${m.name} as work ${st.yes} of ${n} times`;
  if (st.amountMismatch) {
    // Y history was for bigger charges (team rounds); a solo-sized one gets no boost from it
    const d = `you usually expense ${m.name} for bigger orders ($${st.amountMismatch.approvedMin.toFixed(2)}+), this one is $${tx.amount.toFixed(2)}`;
    return { key: "feedback", value: cfg.neutralFeedback, weight: w, note: d, detail: d };
  }
  return { key: "feedback", value: st.value, weight: w, note: detail, detail, learned: st.learned };
}

// 6. email receipt
export function receiptSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const t = new Date(tx.timestamp).getTime();
  let best = 0;
  let items: ItemRead | null = null;
  for (const r of ctx.receipts ?? []) {
    if (!merchantsMatch(r.merchant, m.name) && !merchantsMatch(r.merchant, cleanDescriptor(tx.merchant))) continue;
    const amountOk = r.amount == null || Math.abs(r.amount - tx.amount) <= Math.max(0.01, tx.amount * 0.02);
    const dateOk = !r.timestamp || Math.abs(new Date(r.timestamp).getTime() - t) <= 3 * DAY;
    if (!amountOk || !dateOk) continue;
    best = Math.max(best, r.amount != null ? 1 : 0.5);
    items = readItems(r.items) ?? items;
  }
  if (items) {
    // what's in the basket beats the fact that a receipt exists
    const workish = items.workShare >= 0.5;
    const d = workish
      ? `the receipt shows ${listItems(items.work)}`
      : `the receipt is mostly personal items (${listItems(items.personal)})`;
    return { key: "receipt", value: items.workShare, weight: cfg.weights.receipt, note: d, detail: d, items: items.workShare };
  }
  return {
    key: "receipt",
    value: best,
    weight: cfg.weights.receipt,
    note: best > 0 ? "matching receipt found in email" : undefined,
    detail: best >= 1 ? `the $${tx.amount.toFixed(2)} receipt is in your email` : best > 0 ? `there's a ${m.name} receipt in your email` : undefined,
  };
}

export function allSignals(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig, trips?: Trip[]): SignalResult[] {
  return [
    calendarSignal(tx, ctx, m, cfg),
    tripSignal(tx, ctx, m, cfg, trips),
    officeSignal(tx, ctx, cfg, m),
    merchantTypeSignal(m, cfg),
    feedbackSignal(tx, ctx, m, cfg),
    receiptSignal(tx, ctx, m, cfg),
    shippingSignal(tx, ctx, m, cfg),
    recurringSignal(tx, ctx, m, cfg),
    roleSignal(ctx, m, cfg),
  ];
}
