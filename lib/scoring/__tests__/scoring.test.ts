// run: npx tsx --test lib/scoring/__tests__/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { getScoreBreakdown, scoreTransaction, SPEC_CONFIG, tierFor } from "../index";
import { explainTransaction } from "../explain";
import type { ScoringContext, Transaction } from "../types";

const OFFICE = { lat: 37.7897, lng: -122.3942 }; // SF FiDi

const ctx: ScoringContext = {
  office: { ...OFFICE, workHours: { start: 9, end: 18 }, timeZone: "America/Los_Angeles" },
  calendarEvents: [
    { title: "Acme client dinner", start: "2026-12-02T19:00:00-08:00", end: "2026-12-02T21:00:00-08:00", lat: 37.7968, lng: -122.3995 },
  ],
  trips: [{ start: "2026-12-08", end: "2026-12-10", city: "New York" }],
  feedback: [
    { merchant: "Blue Bottle Coffee", answer: "Y", employeeId: "e1", timestamp: "2026-11-01T09:00:00Z" },
    { merchant: "Whole Foods Market", answer: "N", employeeId: "e1", timestamp: "2026-11-01T09:00:00Z" },
  ],
  receipts: [{ merchant: "Kokkari Estiatorio", amount: 186.4, timestamp: "2026-12-03T05:45:00Z" }],
};

export const tx = (o: Partial<Transaction>): Transaction => ({
  id: "t",
  employeeId: "e1",
  merchant: "X",
  category: "other",
  amount: 10,
  timestamp: "2026-12-02T12:00:00-08:00",
  lat: OFFICE.lat,
  lng: OFFICE.lng,
  status: "new",
  ...o,
});

const dinner = tx({
  merchant: "KOKKARI ESTIATORIO",
  category: "Restaurants",
  amount: 186.4,
  timestamp: "2026-12-02T19:40:00-08:00",
  lat: 37.7972,
  lng: -122.3999,
});

test("client dinner on calendar + receipt -> work, with a human sentence", () => {
  const r = scoreTransaction(dinner, ctx);
  assert.equal(r.tier, "work", `score ${r.score}`);
  assert.match(r.explanation, /^Matched 'Acme client dinner' on your calendar, (under )?\d\.\d mi from the restaurant/);
  assert.equal(r.reason, r.explanation);
});

test("weekend groceries the employee marked N -> personal", () => {
  const r = scoreTransaction(
    tx({ merchant: "WHOLEFDS SFO 10234", category: "Grocery Stores", amount: 143.22, timestamp: "2026-12-06T11:00:00-08:00", lat: 37.7811, lng: -122.4625 }),
    ctx
  );
  assert.equal(r.tier, "personal");
  assert.equal(r.merchant.name, "Whole Foods Market");
  assert.match(r.explanation, /groceries are usually personal/);
});

test("hotel inside an explicit trip, nothing else -> not personal", () => {
  const r = scoreTransaction(
    tx({ merchant: "HOXTON WILLIAMSBURG", category: "Lodging", amount: 289, timestamp: "2026-12-09T23:00:00-05:00", lat: 40.7214, lng: -73.9574 }),
    ctx
  );
  assert.notEqual(r.tier, "personal");
  const office = r.bars.find((b) => b.key === "office")!;
  assert.equal(office.applicable, false, "office signal is dropped while traveling");
});

test("score stays within 0..1 and bars add up to it", () => {
  const r = scoreTransaction(dinner, ctx);
  assert.ok(r.score >= 0 && r.score <= 1);
  const live = r.bars.filter((b) => b.applicable);
  const sum = live.reduce((s, b) => s + b.contribution, 0) / live.reduce((s, b) => s + b.weight, 0);
  assert.ok(Math.abs(sum - r.score) < 0.01, `${sum} vs ${r.score}`);
});

test("tier boundaries follow the config", () => {
  assert.equal(tierFor(SPEC_CONFIG.workThreshold, SPEC_CONFIG), "work");
  assert.equal(tierFor(SPEC_CONFIG.workThreshold - 0.001, SPEC_CONFIG), "unsure");
  assert.equal(tierFor(SPEC_CONFIG.unsureThreshold, SPEC_CONFIG), "unsure");
  assert.equal(tierFor(SPEC_CONFIG.unsureThreshold - 0.001, SPEC_CONFIG), "personal");
});

test("scoring is fast without the llm (<200ms, typically ~1ms)", () => {
  const start = performance.now();
  for (let i = 0; i < 50; i++) scoreTransaction(dinner, ctx);
  const per = (performance.now() - start) / 50;
  assert.ok(per < 200, `${per}ms`);
});

test("getScoreBreakdown returns one bar per signal", async () => {
  const b = await getScoreBreakdown(dinner, ctx);
  assert.deepEqual(
    b.bars.map((x) => x.key),
    ["calendar", "trip", "office", "merchantType", "feedback", "receipt", "shipping", "recurring", "role"]
  );
  assert.equal(b.tier, "work");
  assert.ok(b.bars.every((x) => x.label && x.value >= 0 && x.value <= 1));
});

// explain.ts (gemini) with an injected model
const unsure = tx({ merchant: "SQ *LUCKY DUMPLING HS", category: "Restaurants", amount: 24, timestamp: "2026-12-03T12:30:00-08:00" });

// explain only cares about the tier, so pin it rather than depend on tuned thresholds
const unsureResult = () => ({ ...scoreTransaction(unsure, ctx), tier: "unsure" as const });

test("explain: gemini line is used for unsure", async () => {
  const r = unsureResult();
  const out = await explainTransaction(unsure, r, { generate: async () => '{"reason":"Lunch near the office on a workday, but no meeting on your calendar."}' });
  assert.equal(out.source, "gemini");
  assert.equal(out.reason, "Lunch near the office on a workday, but no meeting on your calendar.");
});

test("explain: malformed llm output falls back to the template", async () => {
  const r = unsureResult();
  const out = await explainTransaction(unsure, r, { generate: async () => "sure! here's a reason" });
  assert.equal(out.source, "template");
  assert.equal(out.reason, r.reason);
});

test("explain: errors and timeouts fall back", async () => {
  const r = unsureResult();
  const a = await explainTransaction(unsure, r, { generate: async () => { throw new Error("429"); }, retries: 0 });
  const b = await explainTransaction(unsure, r, { generate: () => new Promise((res) => setTimeout(() => res("{}"), 200)), timeoutMs: 20, retries: 0 });
  assert.equal(a.source, "template");
  assert.equal(b.source, "template");
});

test("explain: mock gemini (no key) still returns a validated line", async () => {
  delete process.env.GEMINI_API_KEY;
  const out = await explainTransaction(unsure, unsureResult());
  assert.equal(out.source, "mock");
  assert.equal(out.poweredBy, undefined, "no badge for mock output");
  assert.ok(out.reason.length > 8);
});

test("explain: never calls the llm for work/personal", async () => {
  let called = false;
  const r = scoreTransaction(dinner, ctx);
  await explainTransaction(dinner, r, { generate: async () => { called = true; return "{}"; } });
  assert.equal(called, false);
});
