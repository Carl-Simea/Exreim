// Weighted rules, no AI. Start at a neutral base, add/subtract clue weights, clamp to 0..1.
// Every clue that fires adds a human-readable reason.
import { normalizeMerchant } from "./merchant";
import { WEEKDAY_NAMES, daysBetween, distanceKm, formatTime, localParts } from "./time";
import type { Bucket, CalendarEvent, Category, Charge, Company, MerchantInfo, Trip } from "./types";

export const WEIGHTS = {
  base: 0.4,
  calendarMatch: 0.3,
  tripCity: 0.35,
  officeWorkHours: 0.1,
  eveningRide: -0.2,
  mealWithoutWorkContext: -0.15,
  alcohol: -0.1,
  weekend: -0.1,
  habit: -0.25,
  subscription: -0.25,
};

export const CATEGORY_WEIGHTS: Record<Category, number> = {
  hotel: 0.3,
  office_supplies: 0.3,
  travel: 0.2,
  transport: 0.1,
  software: 0.1,
  restaurant: 0,
  coffee: 0,
  other: 0,
  groceries: -0.2,
  entertainment: -0.2,
  streaming: -0.4,
};

export const THRESHOLDS = { work: 0.8, unsure: 0.4 };

const WORK_EVENT = /client|customer|dinner|lunch|onsite|offsite|conference|summit|vendor|partner|team (event|dinner|lunch)/i;
const OFFICE_RADIUS_KM = 1.5;
const TRIP_RADIUS_KM = 50;

export interface ScoreContext {
  company: Company;
  events: CalendarEvent[]; // this employee's
  trips: Trip[]; // this employee's
  history: Charge[]; // this employee's other charges
}

export interface Score {
  score: number;
  bucket: Bucket;
  reasons: string[];
}

export function bucketFor(score: number): Bucket {
  if (score >= THRESHOLDS.work) return "work";
  if (score >= THRESHOLDS.unsure) return "unsure";
  return "personal";
}

const fmt = (w: number) => (w >= 0 ? `+${w.toFixed(2)}` : w.toFixed(2));

export function scoreCharge(charge: Charge, merchant: MerchantInfo, ctx: ScoreContext): Score {
  const reasons: string[] = [];
  let total = WEIGHTS.base;
  const add = (w: number, why: string) => {
    total += w;
    reasons.push(`${fmt(w)} ${why}`);
  };

  const t = Date.parse(charge.timestamp);
  const { date, hour, weekday } = localParts(charge.timestamp);
  const isMeal = merchant.category === "restaurant" || merchant.category === "coffee";

  // 1. Calendar match: a work-ish event around the time of the charge
  const event = ctx.events.find(
    (e) =>
      WORK_EVENT.test(e.title) &&
      t >= Date.parse(e.start) - 30 * 60_000 &&
      t <= Date.parse(e.end) + 90 * 60_000,
  );
  if (event) add(WEIGHTS.calendarMatch, `Calendar: "${event.title}" at ${formatTime(event.start)}`);

  // 2. Work trip city
  const trip = ctx.trips.find(
    (tr) =>
      date >= tr.startDate &&
      date <= tr.endDate &&
      distanceKm(charge.lat, charge.lng, tr.lat, tr.lng) <= TRIP_RADIUS_KM,
  );
  if (trip) add(WEIGHTS.tripCity, `On work trip to ${trip.city} (${trip.purpose}, ${trip.startDate} → ${trip.endDate})`);

  // 3. Near the office during work hours
  const { office, workHours } = ctx.company;
  const isWeekday = weekday >= 1 && weekday <= 5;
  const nearOffice = distanceKm(charge.lat, charge.lng, office.lat, office.lng) <= OFFICE_RADIUS_KM;
  if (nearOffice && isWeekday && hour >= workHours.start && hour < workHours.end) {
    add(WEIGHTS.officeWorkHours, `Near the office during work hours (${formatTime(charge.timestamp)})`);
  }

  // 4. Merchant category
  const catW = CATEGORY_WEIGHTS[merchant.category];
  if (catW !== 0) {
    add(catW, `${merchant.name} is ${merchant.category.replace("_", " ")} (${catW > 0 ? "leans work" : "leans personal"})`);
  }
  // Rides outside work hours with no work event or trip are usually the commute home / going out
  const outsideHours = hour < workHours.start || hour >= workHours.end;
  if (merchant.category === "transport" && outsideHours && !event && !trip) {
    add(WEIGHTS.eveningRide, `Ride outside work hours (${formatTime(charge.timestamp)}) with no work event or trip`);
  }
  if (isMeal && !event && !trip) {
    add(WEIGHTS.mealWithoutWorkContext, "Meal with no work event or trip attached");
  }

  // 5. Receipt: alcohol
  const alcohol = charge.receipt?.items.filter((i) => i.alcohol) ?? [];
  if (alcohol.length) {
    const sum = alcohol.reduce((s, i) => s + i.amount, 0);
    add(WEIGHTS.alcohol, `Receipt has ${alcohol.length} alcoholic item${alcohol.length > 1 ? "s" : ""} ($${sum.toFixed(2)})`);
  }

  // 6. Weekend with no work context
  if (!isWeekday && !event && !trip) add(WEIGHTS.weekend, `Weekend purchase (${WEEKDAY_NAMES[weekday]})`);

  // 7. Personal habits (only for categories that don't already lean work)
  if (catW <= 0) {
    const norm = normalizeMerchant(charge.merchantRaw);
    const prior = ctx.history.filter(
      (h) => h.id !== charge.id && Date.parse(h.timestamp) < t && normalizeMerchant(h.merchantRaw) === norm,
    );
    const sameWeekday = prior.filter((h) => localParts(h.timestamp).weekday === weekday);
    const monthly = prior.find((h) => {
      const d = daysBetween(h.timestamp, charge.timestamp);
      return d >= 25 && d <= 35 && Math.abs(h.amount - charge.amount) <= charge.amount * 0.1;
    });
    if (monthly) {
      add(WEIGHTS.subscription, `Recurring monthly charge (also $${monthly.amount.toFixed(2)} on ${monthly.timestamp.slice(0, 10)})`);
    } else if (sameWeekday.length >= 3) {
      add(WEIGHTS.habit, `Habit: ${merchant.name} on ${WEEKDAY_NAMES[weekday]}s (${sameWeekday.length} times before)`);
    }
  }

  const score = Math.round(Math.min(1, Math.max(0, total)) * 100) / 100;
  return { score, bucket: bucketFor(score), reasons };
}
