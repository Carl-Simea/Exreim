// shipping, recurring, role signals + gift guard
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreTransaction } from "../index";
import { detectRecurrence } from "../signals2";
import { resolveMerchantSync } from "../merchant";
import type { ScoringContext, Transaction } from "../types";

const SF = { lat: 37.7897, lng: -122.3942 };
const CHI = { lat: 41.8841, lng: -87.6277 };
const tx = (o: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36).slice(2),
  employeeId: "e1",
  merchant: "X",
  category: "",
  amount: 10,
  timestamp: "2026-11-04T12:00:00-08:00",
  lat: SF.lat,
  lng: SF.lng,
  status: "new",
  ...o,
});
const ctx = (o: Partial<ScoringContext> = {}): ScoringContext => ({
  calendarEvents: [],
  trips: [],
  office: { ...SF, workHours: { start: 9, end: 18 }, timeZone: "America/Los_Angeles" },
  feedback: [],
  ...o,
});
const sig = (r: ReturnType<typeof scoreTransaction>, k: string) => r.breakdown.find((s) => s.key === k);

test("shipping: office address counts as work, home as personal, missing is n/a", () => {
  const t = tx({ merchant: "AMZN Mktp US*2K3", amount: 64.21, lat: 37.75, lng: -122.43 });
  const receipt = { merchant: "Amazon", amount: 64.21, timestamp: t.timestamp };
  const office = scoreTransaction(t, ctx({ receipts: [{ ...receipt, shipTo: { ...SF } }] }));
  const home = scoreTransaction(t, ctx({ receipts: [{ ...receipt, shipTo: { label: "home", lat: 37.75, lng: -122.43 } }] }));
  const none = scoreTransaction(t, ctx({ receipts: [receipt] }));
  assert.equal(sig(office, "shipping")?.value, 1);
  assert.equal(sig(home, "shipping")?.value, 0);
  assert.equal(sig(none, "shipping")?.applicable, false);
  assert.ok(office.score > home.score);
});

test("online orders: billing location doesn't count as near/far from office", () => {
  const r = scoreTransaction(tx({ merchant: "AMZN Mktp US*2K3", lat: 37.75, lng: -122.43 }), ctx());
  assert.equal(sig(r, "office")?.applicable, false);
});

test("recurring: monthly same-price charges are a subscription; prior decisions set the value", () => {
  const prior = ["2026-08-04", "2026-09-04", "2026-10-04"].map((d, i) =>
    tx({ id: `p${i}`, merchant: "FIGMA", amount: 15, timestamp: `${d}T12:00:00-07:00`, status: "paid" })
  );
  const t = tx({ merchant: "FIGMA", amount: 15 });
  const m = resolveMerchantSync(t.merchant);
  const rec = detectRecurrence(t, ctx({ charges: prior }), m);
  assert.equal(rec?.kind, "subscription");
  assert.equal(rec?.priorWork, 3);
  assert.equal(sig(scoreTransaction(t, ctx({ charges: prior })), "recurring")?.value, 1);
  // one earlier charge isn't a pattern
  assert.equal(detectRecurrence(t, ctx({ charges: prior.slice(2) }), m), null);
});

test("role: changes the answer only for categories it knows", () => {
  const coffee = tx({ merchant: "STARBUCKS 123" });
  const ae = scoreTransaction(coffee, ctx({ role: "Account Executive" }));
  const eng = scoreTransaction(coffee, ctx({ role: "Software Engineer" }));
  assert.ok((sig(ae, "role")?.value ?? 0) >= 0.7);
  assert.equal(sig(eng, "role")?.applicable, false);
  assert.equal(sig(scoreTransaction(coffee, ctx()), "role")?.applicable, false);
});

test("gift guard: souvenirs on a confirmed trip never auto-approve", () => {
  const meeting = {
    title: "Acme onsite",
    start: "2026-11-04T09:00:00-06:00",
    end: "2026-11-04T17:00:00-06:00",
    lat: CHI.lat,
    lng: CHI.lng,
  };
  const t = tx({ merchant: "GARRETT POPCORN SHOPS", category: "Candy & Confectionery", amount: 42, timestamp: "2026-11-04T14:40:00-06:00", ...CHI });
  const r = scoreTransaction(t, ctx({ calendarEvents: [meeting], trips: [{ start: "2026-11-02", end: "2026-11-06", city: "Chicago", ...CHI }] }));
  assert.notEqual(r.tier, "work");
  if (r.guard) assert.match(r.reason, /gift or souvenir/);
  // but the same trip still auto-approves the hotel
  const hotel = scoreTransaction(
    tx({ merchant: "HILTON CHICAGO", amount: 289, timestamp: "2026-11-04T08:00:00-06:00", ...CHI }),
    ctx({ calendarEvents: [meeting], trips: [{ start: "2026-11-02", end: "2026-11-06", city: "Chicago", ...CHI }] })
  );
  assert.equal(hotel.guard, undefined);
});

test("receipt line items: the basket decides, not the store", () => {
  const t = tx({ merchant: "AMZN Mktp US*K93", amount: 85.42 });
  const r = (items: { name: string; price: number }[]) =>
    scoreTransaction(t, ctx({ receipts: [{ merchant: "Amazon", amount: 85.42, timestamp: t.timestamp, items }] }));
  const work = r([{ name: "Printer paper, 5 ream", price: 40 }, { name: "Whiteboard markers", price: 12 }]);
  const pers = r([{ name: "Dog treats", price: 20 }, { name: "Board game", price: 40 }]);
  assert.equal(sig(work, "receipt")?.value, 1);
  assert.match(sig(work, "receipt")?.detail ?? "", /printer paper/);
  assert.equal(sig(pers, "receipt")?.value, 0);
  assert.notEqual(pers.tier, "work");
});

test("evidence guard: merchant type and role alone never auto-approve", () => {
  // a hotel 300 mi from the office with no meeting, no trip, no answers: could be a vacation
  const r = scoreTransaction(tx({ merchant: "HYATT REGENCY", amount: 240, lat: 34.05, lng: -118.24 }), ctx({ role: "Account Executive" }));
  assert.notEqual(r.tier, "work");
});

test("Dig Inn is a salad place, not a hotel", () => {
  assert.equal(resolveMerchantSync("DIG INN 7688").category, "fast food");
});
