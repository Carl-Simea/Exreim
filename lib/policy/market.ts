/**
 * Market prices for the fairness check (hotels, flights). Pure and client-safe.
 *
 * The live number comes from Nimble (lib/sponsors/nimble.ts → marketPrice). This file holds
 * the parts that must be deterministic: which market a charge belongs to, the route or city
 * it's for, and the estimate model used when Nimble is off or has no fresh sample. Code
 * compares prices, never the LLM.
 */
import { cityAt } from "./cities";
import { localDay, matchCategory } from "./engine";
import type { CityKey, LineItem, MarketPrice, PolicyContext, PolicyRules, PolicyTx } from "./types";

export const AIRPORTS: Record<CityKey, string[]> = {
  nyc: ["JFK", "LGA", "EWR"],
  chicago: ["ORD", "MDW"],
  sf: ["SFO", "OAK"],
  la: ["LAX", "BUR"],
};

const SHORT: Record<CityKey, string> = { nyc: "NYC", chicago: "Chicago", sf: "SF", la: "LA" };

/** typical business-hotel nightly rate, before day-of-week and season */
const HOTEL_BASE: Record<CityKey, number> = { nyc: 289, chicago: 219, sf: 265, la: 205 };

/** typical economy round trip, booked ~2 weeks out */
const FLIGHT_BASE: Record<string, number> = {
  "chicago-nyc": 289,
  "nyc-sf": 449,
  "la-nyc": 419,
  "chicago-sf": 349,
  "chicago-la": 319,
  "la-sf": 169,
};

export type MarketQuery =
  | { kind: "hotel"; city: CityKey; date: string; nights: number; label: string }
  | { kind: "flight"; from: CityKey; to: CityKey; date: string; label: string };

export const cityLabel = (c: CityKey) => SHORT[c];

/** "JFK → ORD" style route from receipt lines, if the itinerary is on the receipt */
export function routeFromItems(items: LineItem[] | undefined): { from: CityKey; to: CityKey } | null {
  for (const it of items ?? []) {
    const codes = it.name.toUpperCase().match(/\b[A-Z]{3}\b/g) ?? [];
    const cities = codes.map((code) => (Object.keys(AIRPORTS) as CityKey[]).find((k) => AIRPORTS[k].includes(code))).filter((c): c is CityKey => Boolean(c));
    if (cities.length >= 2 && cities[0] !== cities[1]) return { from: cities[0], to: cities[1] };
  }
  return null;
}

/** Which market price a charge needs, or null if its category isn't market-checked. */
export function marketQuery(tx: PolicyTx, items: LineItem[] | undefined, rules: PolicyRules, ctx: PolicyContext = {}): MarketQuery | null {
  const cat = matchCategory(tx, rules);
  if (!cat?.market) return null;
  const date = localDay(tx.timestamp ?? new Date().toISOString(), ctx.timezone ?? "America/New_York");
  if (cat.market === "hotel") {
    const city = ctx.city ?? cityAt(tx.lat, tx.lng) ?? ctx.tripCity ?? null;
    if (!city) return null;
    const nights = Math.max(1, tx.nights ?? ctx.tripNights ?? 1);
    return { kind: "hotel", city, date, nights, label: `${SHORT[city]} hotel` };
  }
  const route = routeFromItems(items) ?? (ctx.homeCity && ctx.tripCity && ctx.homeCity !== ctx.tripCity ? { from: ctx.homeCity, to: ctx.tripCity } : null);
  if (!route) return null;
  return { kind: "flight", ...route, date, label: `${SHORT[route.from]} → ${SHORT[route.to]}` };
}

export const marketKey = (q: MarketQuery) => (q.kind === "hotel" ? `hotel:${q.city}:${q.date}` : `flight:${q.from}-${q.to}:${q.date}`);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

/**
 * Deterministic estimate: base rate × day of week × season × a small per-date wobble.
 * Same query, same number, everywhere (page, tests, Archil sandbox).
 */
export function estimateMarket(q: MarketQuery): MarketPrice {
  const d = new Date(`${q.date}T12:00:00Z`);
  const dow = d.getUTCDay();
  const month = d.getUTCMonth();
  const season = [0.86, 0.9, 1.0, 1.04, 1.08, 1.1, 1.06, 1.02, 1.1, 1.12, 1.0, 0.94][month];
  const wobble = 0.95 + hash(marketKey(q)) * 0.1;
  if (q.kind === "hotel") {
    const weekday = dow >= 1 && dow <= 4 ? 1.06 : 0.9; // business hotels peak Mon-Thu
    const perUnit = Math.round(HOTEL_BASE[q.city] * weekday * season * wobble);
    return { kind: "hotel", perUnit, units: q.nights, label: q.label, source: "estimate" };
  }
  const key = [q.from, q.to].sort().join("-");
  const base = FLIGHT_BASE[key] ?? 380;
  const peak = dow === 1 || dow === 5 || dow === 0 ? 1.12 : 0.96;
  const perUnit = Math.round(base * peak * season * wobble);
  return { kind: "flight", perUnit, units: 1, label: q.label, source: "estimate" };
}

/** sanity bounds for a scraped unit price */
export const MARKET_BOUNDS = { hotel: [60, 1500], flight: [49, 2500] } as const;

/** median of prices inside the bounds; null if the sample is too thin to trust */
export function robustMedian(prices: number[], kind: MarketQuery["kind"], minSample = 5): { median: number; n: number } | null {
  const [lo, hi] = MARKET_BOUNDS[kind];
  const ok = prices.filter((p) => Number.isFinite(p) && p >= lo && p <= hi).sort((a, b) => a - b);
  if (ok.length < minSample) return null;
  // drop the top and bottom 10% (sponsored listings, "from $49" teasers)
  const cut = Math.floor(ok.length * 0.1);
  const core = ok.slice(cut, ok.length - cut);
  const mid = Math.floor(core.length / 2);
  const median = core.length % 2 ? core[mid] : (core[mid - 1] + core[mid]) / 2;
  return { median: Math.round(median), n: ok.length };
}
