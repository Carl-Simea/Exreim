// run: npx tsx --test lib/scoring/__tests__/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreTransaction, tierFor } from "../index";
import { explainTransaction } from "../explain";
import type { ScoringContext, Transaction } from "../types";

const OFFICE = { lat: 37.7897, lng: -122.3942 }; // SF FiDi

const ctx: ScoringContext = {
  office: { ...OFFICE, workHours: { start: 9, end: 18 }, timeZone: "America/Los_Angeles" },
  calendarEvents: [
    {
      title: "Lunch w/ Acme client",
      start: "2026-12-02T12:00:00-08:00",
      end: "2026-12-02T13:30:00-08:00",
      lat: 37.7936,
      lng: -122.3958,
    },
  ],
  trips: [{ start: "2026-12-08", end: "2026-12-10", city: "New York" }],
  feedback: [
    { merchant: "Blue Bottle Coffee", answer: "Y" },
    { merchant: "Blue Bottle Coffee", answer: "Y" },
    { merchant: "Whole Foods", answer: "N" },
  ],
  receipts: [
    { merchant: "Delta Air Lines", amount: 412.3, timestamp: "2026-12-08T07:10:00Z" },
    { merchant: "Kokkari Estiatorio", amount: 86.4, timestamp: "2026-12-02T20:45:00Z" },
  ],
};

const tx = (o: Partial<Transaction>): Transaction => ({
  id: "t",
  employeeId: "e1",
  merchant: "X",
  category: "other",
  amount: 10,
  timestamp: "2026-12-02T12:00:00-08:00",
  lat: OFFICE.lat,
  lng: OFFICE.lng,
  status: "pending",
  ...o,
});

// with the spec weights a local meal tops out below 0.8 (restaurant = 0.5 merchant score),
// so a client lunch with calendar + office + receipt lands in "unsure" at 0.70
test("client lunch during calendar event near office -> unsure (0.70)", () => {
  const r = scoreTransaction(
    tx({
      merchant: "Kokkari Estiatorio",
      category: "restaurant",
      amount: 86.4,
      timestamp: "2026-12-02T12:40:00-08:00",
      lat: 37.7968,
      lng: -122.3995,
    }),
    ctx
  );
  assert.equal(r.tier, "unsure");
  assert.equal(r.score, 0.7);
  assert.ok(r.signals.some((s) => s.includes("Acme")));
});

test("flight on work trip with email receipt -> work", () => {
  const r = scoreTransaction(
    tx({
      merchant: "Delta Air Lines",
      category: "airline",
      amount: 412.3,
      timestamp: "2026-12-08T07:00:00Z",
      lat: 40.6413,
      lng: -73.7781,
    }),
    // calendar 0.35 + trip 0.2 + airline 0.1 + receipt 0.1 + neutral feedback 0.05 = 0.80
    { ...ctx, calendarEvents: [{ title: "Flight SFO-JFK", start: "2026-12-08T06:30:00Z", end: "2026-12-08T12:00:00Z" }] }
  );
  assert.equal(r.tier, "work");
});

test("coffee near office on a weekday, past Y answers -> personal (0.30)", () => {
  const r = scoreTransaction(
    tx({
      merchant: "Blue Bottle Coffee",
      category: "coffee",
      amount: 6.5,
      timestamp: "2026-12-03T10:15:00-08:00",
    }),
    ctx
  );
  // office 0.15 + merchant 0.05 + feedback 0.10 = 0.30 -> personal by weights alone
  assert.equal(r.tier, "personal");
  assert.ok(Math.abs(r.score - 0.3) < 1e-9, `score ${r.score}`);
});

test("hotel during NY trip, no event or receipt -> unsure", () => {
  const r = scoreTransaction(
    tx({
      merchant: "The Hoxton Williamsburg",
      category: "hotel",
      amount: 289,
      timestamp: "2026-12-09T23:00:00-05:00",
      lat: 40.7214,
      lng: -73.9574,
    }),
    { ...ctx, receipts: [{ merchant: "Hoxton" }] }
  );
  // trip 0.2 + hotel 0.1 + neutral feedback 0.05 + receipt (merchant only) 0.05 = 0.40
  assert.equal(r.tier, "unsure");
  assert.match(r.reason, /Was this for work\?/);
});

test("weekend groceries, marked N before -> personal", () => {
  const r = scoreTransaction(
    tx({
      merchant: "Whole Foods Market",
      category: "groceries",
      amount: 143.22,
      timestamp: "2026-12-06T11:00:00-08:00",
      lat: 37.7811,
      lng: -122.4625,
    }),
    ctx
  );
  assert.equal(r.tier, "personal");
  assert.equal(r.score, 0);
});

test("tier boundaries", () => {
  assert.equal(tierFor(0.8), "work");
  assert.equal(tierFor(0.799), "unsure");
  assert.equal(tierFor(0.4), "unsure");
  assert.equal(tierFor(0.399), "personal");
});

test("score is a 0-1 weighted sum, max 1", () => {
  const r = scoreTransaction(
    tx({
      merchant: "Delta Air Lines",
      category: "airline",
      amount: 412.3,
      timestamp: "2026-12-08T10:00:00-08:00",
    }),
    {
      ...ctx,
      office: { ...ctx.office, workHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } },
      calendarEvents: [{ title: "Offsite", start: "2026-12-08T09:00:00-08:00", end: "2026-12-08T17:00:00-08:00" }],
      feedback: [{ merchant: "Delta", answer: "yes" }],
    }
  );
  assert.equal(r.score, 1);
});

// explain.ts
const unsureTx = tx({
  merchant: "The Hoxton Williamsburg",
  category: "hotel",
  amount: 289,
  timestamp: "2026-12-09T23:00:00-05:00",
  lat: 40.7214,
  lng: -73.9574,
});
const unsureCtx = { ...ctx, receipts: [{ merchant: "Hoxton" }] };

test("explain uses gemini line for unsure", async () => {
  const r = scoreTransaction(unsureTx, unsureCtx);
  const out = await explainTransaction(unsureTx, r, {
    generate: async () => '"Hotel during your NYC trip, but no matching meeting or full receipt."\n\nextra',
  });
  assert.equal(out.source, "gemini");
  assert.equal(out.reason, "Hotel during your NYC trip, but no matching meeting or full receipt.");
});

test("explain falls back to template when gemini throws", async () => {
  const r = scoreTransaction(unsureTx, unsureCtx);
  const out = await explainTransaction(unsureTx, r, {
    generate: async () => {
      throw new Error("429");
    },
  });
  assert.equal(out.source, "template");
  assert.equal(out.reason, r.reason);
});

test("explain falls back on timeout", async () => {
  const r = scoreTransaction(unsureTx, unsureCtx);
  const out = await explainTransaction(unsureTx, r, {
    generate: () => new Promise((res) => setTimeout(() => res("too late"), 200)),
    timeoutMs: 20,
  });
  assert.equal(out.source, "template");
});

test("explain skips gemini for work/personal", async () => {
  let called = false;
  const r = scoreTransaction(tx({ category: "groceries", timestamp: "2026-12-06T11:00:00-08:00" }), ctx);
  const out = await explainTransaction(tx({}), r, {
    generate: async () => {
      called = true;
      return "nope";
    },
  });
  assert.equal(called, false);
  assert.equal(out.source, "template");
});
