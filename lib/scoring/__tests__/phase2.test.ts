// merchant cleanup, trip inference, learning
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanDescriptor, resolveMerchant, resolveMerchantSync, _clearMerchantCache } from "../merchant";
import { inferTrips } from "../trips";
import { feedbackStats } from "../memory";
import { scoreTransaction } from "../index";
import type { ScoringContext, Transaction } from "../types";

const SF = { lat: 37.7897, lng: -122.3942 };
const base = (o: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36).slice(2),
  employeeId: "e1",
  merchant: "X",
  category: "",
  amount: 10,
  timestamp: "2026-11-02T12:00:00-08:00",
  lat: SF.lat,
  lng: SF.lng,
  status: "new",
  ...o,
});
const office = { ...SF, workHours: { start: 9, end: 18 }, timeZone: "America/Los_Angeles" };

test("messy card names -> real merchants", () => {
  const cases: [string, string, string][] = [
    ["SQ *JOES COFFEE 4421", "Joe Coffee", "coffee"],
    ["TST* BLUE BOTTLE COFFE", "Blue Bottle Coffee", "coffee"],
    ["UBER   *TRIP", "Uber", "rideshare"],
    ["DELTA AIR 0062312345", "Delta Air Lines", "airline"],
    ["WHOLEFDS SFO 10234", "Whole Foods Market", "groceries"],
    ["AMZN Mktp US*2K3", "Amazon", "marketplace"],
    ["DD *DOORDASH CHIPOTLE", "DoorDash", "food delivery"],
    ["NETFLIX.COM", "Netflix", "streaming"],
    ["GITHUB INC", "GitHub", "software"],
  ];
  for (const [raw, name, cat] of cases) {
    const m = resolveMerchantSync(raw);
    assert.equal(m.name, name, raw);
    assert.equal(m.category, cat, raw);
  }
  assert.equal(cleanDescriptor("SQ *LUCKY DUMPLING HS 4421"), "Lucky Dumpling HS");
});

test("unknown merchant falls back to search, then caches", async () => {
  _clearMerchantCache();
  let calls = 0;
  const search = async () => {
    calls++;
    return [
      { title: "Saison - San Francisco, CA - Yelp", description: "Michelin restaurant, tasting menu dinner. Reservations recommended." },
      { title: "Saison | Restaurant", description: "Dining room and bar menu" },
    ];
  };
  const a = await resolveMerchant("SAISON SF 9921", "Misc", { search, useDb: false });
  const b = await resolveMerchant("SAISON SF 9921", "Misc", { search, useDb: false });
  assert.equal(a.source, "search");
  assert.equal(a.name, "Saison");
  assert.equal(a.category, "restaurant");
  assert.equal(b.source, "search", "cache keeps where it came from");
  assert.equal(calls, 1);
});

test("search failure falls back to card category, no throw", async () => {
  _clearMerchantCache();
  const m = await resolveMerchant("ZZQ HOLDINGS 12", "Restaurants", {
    search: async () => {
      throw new Error("down");
    },
    useDb: false,
  });
  assert.equal(m.category, "restaurant");
});

const tripCtx: ScoringContext = {
  office,
  trips: [],
  feedback: [],
  calendarEvents: [
    { title: "Flight UA 1532 SFO -> EWR", start: "2026-10-13T07:30:00-07:00", end: "2026-10-13T16:00:00-04:00" },
    { title: "Brightline kickoff", start: "2026-10-14T10:00:00-04:00", end: "2026-10-14T12:00:00-04:00", lat: 40.7069, lng: -74.0113, location: "New York" },
  ],
  charges: [base({ merchant: "UNITED 0162345678901", category: "Airlines", amount: 512, timestamp: "2026-09-20T20:00:00-07:00" })],
};

test("infers a confirmed NYC trip from calendar + flight", () => {
  const trips = inferTrips(tripCtx);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].city, "New York");
  assert.equal(trips[0].confirmed, true);
  assert.ok(new Date(trips[0].start) <= new Date("2026-10-13T05:00:00-07:00"), "covers the airport ride");
});

test("charge in the trip city on trip dates gets the trip signal; same dates at home doesn't", () => {
  const nyc = scoreTransaction(base({ merchant: "SQ *BLUESTONE LANE", category: "Restaurants", timestamp: "2026-10-14T08:15:00-04:00", lat: 40.7071, lng: -74.0098 }), tripCtx);
  const trip = nyc.breakdown.find((s) => s.key === "trip")!;
  assert.equal(trip.value, 1);
  assert.match(trip.detail!, /New York trip/);

  const home = scoreTransaction(base({ merchant: "SAFEWAY #1234", category: "Grocery Stores", timestamp: "2026-10-14T18:15:00-07:00", lat: 37.75, lng: -122.43 }), tripCtx);
  assert.equal(home.breakdown.find((s) => s.key === "trip")!.value, 0);
});

test("flight + hotel with no work calendar = unconfirmed (vacation-ish)", () => {
  const ctx: ScoringContext = {
    office,
    trips: [],
    feedback: [],
    calendarEvents: [],
    charges: [
      base({ merchant: "HAWAIIAN AIR", category: "Airlines", timestamp: "2026-11-01T10:00:00-08:00" }),
      base({ merchant: "HILTON HAWAIIAN VILLAGE", category: "Lodging", timestamp: "2026-11-21T10:00:00-10:00", lat: 21.2847, lng: -157.8378 }),
    ],
  };
  const trips = inferTrips(ctx);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].confirmed, false);
  assert.equal(trips[0].city, "Honolulu");
});

test("feedback: recency weighted, per employee", () => {
  const fb = [
    { merchant: "Philz Coffee", answer: "N", employeeId: "e1", timestamp: "2026-01-01T00:00:00Z" },
    { merchant: "Philz Coffee", answer: "Y", employeeId: "e1", timestamp: "2026-10-30T00:00:00Z" },
    { merchant: "Philz Coffee", answer: "N", employeeId: "e2", timestamp: "2026-10-30T00:00:00Z" },
  ];
  const s = feedbackStats(fb, "Philz Coffee", { employeeId: "e1", now: "2026-11-01T00:00:00Z", halfLifeDays: 60 });
  assert.equal(s.yes, 1);
  assert.equal(s.no, 1);
  assert.ok(s.value! > 0.9, `recent Y should dominate, got ${s.value}`);
});

test("3 Y answers for a merchant -> next charge there is work", () => {
  const ctx: ScoringContext = {
    office,
    trips: [],
    calendarEvents: [],
    feedback: ["2026-10-01", "2026-10-08", "2026-10-15"].map((d) => ({ merchant: "Philz Coffee", answer: "Y", employeeId: "e1", timestamp: `${d}T17:00:00Z` })),
  };
  const coffee = base({ merchant: "SQ *PHILZ COFFEE FRONT", category: "Restaurants", amount: 38, timestamp: "2026-11-03T09:20:00-08:00" });
  const before = scoreTransaction(coffee, { ...ctx, feedback: ctx.feedback.slice(0, 2) });
  const after = scoreTransaction(coffee, ctx);
  assert.notEqual(before.tier, "work");
  assert.equal(after.tier, "work");
  assert.equal(after.learned, "work");
  assert.match(after.explanation, /marked Philz Coffee as work 3 times/);

  // a different employee doesn't inherit e1's answers
  const other = scoreTransaction({ ...coffee, employeeId: "e2" }, ctx);
  assert.notEqual(other.learned, "work");
});

test("agent A's snake_case categories map to canonical ones", () => {
  assert.equal(resolveMerchantSync("ACME PAPER CO", "office_supplies").category, "office supplies");
  assert.equal(resolveMerchantSync("CORNER MART 22", "convenience").category, "convenience");
  assert.equal(resolveMerchantSync("SOME SAAS 9", "subscription").category, "digital");
  assert.equal(resolveMerchantSync("NETFLIX.COM", "subscription").category, "streaming", "table wins over card category");
});
