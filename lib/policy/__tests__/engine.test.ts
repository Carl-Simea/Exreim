// run: npx tsx --test lib/policy/__tests__/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_POLICY_TEXT, DEFAULT_RULES } from "../defaults";
import { evaluate, hits, matchCategory } from "../engine";
import { cityAt, cityFromName } from "../cities";
import { lintPolicy } from "../lint";
import { PolicyRules, type LineItem, type PolicyRules as Rules } from "../types";

const R = DEFAULT_RULES;
// Tue 2026-12-01 13:00 New York, Sat 2026-12-05 13:00 New York
const TUE = "2026-12-01T18:00:00.000Z";
const SAT = "2026-12-05T18:00:00.000Z";
const NYC = { lat: 40.7549, lng: -73.984 };
const CHI = { lat: 41.8789, lng: -87.6359 };
const with_ = (patch: Partial<Rules>): Rules => ({ ...R, ...patch });
const li = (name: string, price: number, quantity = 1, purpose?: LineItem["purpose"]): LineItem => ({ name, price, quantity, purpose });

// ---------- matching ----------

test("keyword match is whole-word and plural-tolerant", () => {
  assert.ok(hits("2 Beers", "beer"));
  assert.ok(hits("Pale Ale 16oz", "pale ale"));
  assert.ok(!hits("Ginger Ale", "gin"));
  assert.ok(!hits("Drumstick wings", "rum"));
  assert.ok(hits("office_supplies", "office supplies"));
});

test("category: card category beats merchant noise", () => {
  assert.equal(matchCategory({ merchant: "Keens Steakhouse", category: "restaurant" }, R)?.name, "meals");
  assert.equal(matchCategory({ merchant: "Hilton Chicago", category: "hotel" }, R)?.name, "lodging");
  assert.equal(matchCategory({ merchant: "Uber", category: "rideshare" }, R)?.name, "transport");
  assert.equal(matchCategory({ merchant: "Staples", category: "office_supplies" }, R)?.name, "supplies");
  assert.equal(matchCategory({ merchant: "Netflix", category: "subscription" }, R), null);
});

// ---------- per-category caps ----------

test("per-transaction cap trims the excess", () => {
  const r = evaluate({ amount: 72, merchant: "Uber", category: "rideshare", timestamp: TUE }, [], R);
  assert.equal(r.status, "partial");
  assert.equal(r.approvedAmount, 60);
  assert.equal(r.excluded[0].kind, "cap");
  assert.match(r.excluded[0].reason, /transport capped at \$60/);
});

test("per-day cap counts what was already spent today in that category", () => {
  const r = evaluate({ amount: 50, merchant: "Sweetgreen", category: "restaurant", timestamp: TUE }, [], R, {
    spentTodayByCategory: { meals: 40 },
  });
  assert.equal(r.approvedAmount, 35);
  assert.equal(r.status, "partial");
});

test("per-night cap multiplies by nights", () => {
  const rules = with_({ perDiem: false, receiptRequiredOver: null });
  const r = evaluate({ amount: 600, merchant: "Marriott", category: "hotel", timestamp: TUE, nights: 2 }, [], rules);
  assert.equal(r.approvedAmount, 500);
});

test("v1 spentTodayInCategory still works", () => {
  const r = evaluate({ amount: 90, merchant: "Sushi Place", category: "restaurant", spentTodayInCategory: 30, timestamp: TUE }, [li("Omakase", 90)], R);
  assert.equal(r.approvedAmount, 45);
});

// ---------- daily + trip totals ----------

test("daily total caps across categories", () => {
  const r = evaluate({ amount: 90, merchant: "Staples", category: "office_supplies", timestamp: TUE }, [li("Toner", 90)], R, { spentToday: 450 });
  assert.equal(r.approvedAmount, 50);
  assert.ok(r.excluded.some((e) => /daily max \$500/.test(e.reason)));
});

test("trip total caps once the trip budget is used", () => {
  const r = evaluate({ amount: 40, merchant: "Uber", category: "rideshare", timestamp: TUE, ...CHI }, [], R, {
    homeCity: "nyc",
    tripSpent: 1980,
  });
  assert.equal(r.approvedAmount, 20);
  assert.ok(r.excluded.some((e) => /trip max \$2,000\.00/.test(e.reason)));
});

test("trip total ignored at home", () => {
  const r = evaluate({ amount: 40, merchant: "Uber", category: "rideshare", timestamp: TUE, ...NYC }, [], R, { homeCity: "nyc", tripSpent: 1980 });
  assert.equal(r.approvedAmount, 40);
});

// ---------- per diem ----------

test("cities resolve from coordinates and names", () => {
  assert.equal(cityAt(CHI.lat, CHI.lng), "chicago");
  assert.equal(cityAt(41.9742, -87.9073), "chicago"); // ORD
  assert.equal(cityAt(40.7769, -73.874), "nyc"); // LGA
  assert.equal(cityAt(47.6, -122.3), null); // Seattle: not in table
  assert.equal(cityFromName("New York, NY"), "nyc");
  assert.equal(cityFromName("San Francisco, CA"), "sf");
});

test("per diem replaces the meal cap while travelling (full day)", () => {
  const r = evaluate({ amount: 120, merchant: "Au Cheval", category: "restaurant", timestamp: TUE, ...CHI }, [li("Burger", 120)], R, {
    homeCity: "nyc",
    tripDay: "middle",
  });
  assert.equal(r.perDiemCity, "chicago");
  assert.equal(r.approvedAmount, 92);
  assert.match(r.excluded[0].reason, /Chicago meals per diem \$92\.00\/day/);
});

test("per diem: first/last travel day is 75%", () => {
  const r = evaluate({ amount: 120, merchant: "Au Cheval", category: "restaurant", timestamp: TUE, ...CHI }, [li("Burger", 120)], R, {
    homeCity: "nyc",
    tripDay: "first",
  });
  assert.equal(r.approvedAmount, 69);
});

test("per diem lodging uses city rate × nights", () => {
  const r = evaluate({ amount: 687.42, merchant: "Hilton Chicago", category: "hotel", timestamp: TUE, ...CHI }, [li("Room", 687.42)], R, {
    homeCity: "nyc",
    tripNights: 2,
  });
  assert.equal(r.approvedAmount, 474);
  assert.equal(r.status, "partial");
});

test("per diem off: normal category cap applies on trips", () => {
  const r = evaluate({ amount: 120, merchant: "Au Cheval", category: "restaurant", timestamp: TUE, ...CHI }, [li("Burger", 120)], with_({ perDiem: false }), {
    homeCity: "nyc",
  });
  assert.equal(r.approvedAmount, 75);
  assert.equal(r.perDiemCity, null);
});

// ---------- banned items ----------

test("the $54 dinner with 2 beers pays $42", () => {
  const r = evaluate({ amount: 54, merchant: "Joe's Grill", category: "restaurant", timestamp: TUE }, [li("Burger", 18), li("Salmon", 20), li("Beer", 12, 2), li("Ginger Ale", 4)], R);
  assert.equal(r.approvedAmount, 42);
  assert.equal(r.status, "partial");
  assert.equal(r.allowed, true);
  assert.deepEqual(r.excluded.map((e) => [e.item, e.kind]), [["2× Beer", "banned"]]);
  assert.match(r.excluded[0].reason, /alcohol/);
});

test("tax and tip are spread across items proportionally", () => {
  // items $40 (+ $10 tax/tip = $50). Wine was 25% of items so 25% of the total goes.
  const r = evaluate({ amount: 50, merchant: "Marea", category: "restaurant", timestamp: TUE }, [li("Pasta", 30), li("Glass of wine", 10)], R);
  assert.equal(r.approvedAmount, 37.5);
});

test("tobacco and gift cards are banned", () => {
  const r = evaluate({ amount: 70, merchant: "CVS Pharmacy", category: "pharmacy", timestamp: TUE }, [li("Printer paper", 10), li("Marlboro Gold", 12), li("Visa Gift Card $50", 48)], R);
  assert.equal(r.approvedAmount, 10);
  assert.deepEqual(r.excluded.map((e) => e.kind), ["banned", "banned"]);
  assert.ok(r.excluded.some((e) => /tobacco/.test(e.reason)));
  assert.ok(r.excluded.some((e) => /gift cards/.test(e.reason)));
});

test("banned merchant without a receipt is rejected", () => {
  const r = evaluate({ amount: 40, merchant: "Total Wine & More", category: "convenience", timestamp: TUE }, [], R);
  assert.equal(r.status, "rejected");
  assert.equal(r.allowed, false);
  assert.equal(r.excluded[0].kind, "merchant");
});

// ---------- mixed receipts ----------

test("mixed CVS receipt: work part paid, personal part dropped", () => {
  const r = evaluate({ amount: 30, merchant: "CVS Pharmacy", category: "pharmacy", timestamp: TUE }, [li("Toilet Paper 12pk", 14.2), li("Shampoo", 8.8), li("Hand Soap", 7)], R);
  assert.equal(r.status, "partial");
  assert.equal(r.approvedAmount, 21.2);
  assert.deepEqual(r.excluded.map((e) => [e.item, e.kind]), [["Shampoo", "personal"]]);
});

test("vision purpose tag beats keywords both ways", () => {
  const r = evaluate({ amount: 30, merchant: "CVS Pharmacy", category: "pharmacy", timestamp: TUE }, [li("Toothpaste (office kitchen)", 10, 1, "work"), li("Birthday balloon", 20, 1, "personal")], R);
  assert.equal(r.approvedAmount, 10);
  assert.equal(r.excluded[0].item, "Birthday balloon");
});

test("all-personal receipt is rejected", () => {
  const r = evaluate({ amount: 20, merchant: "CVS Pharmacy", category: "pharmacy", timestamp: TUE }, [li("Shampoo", 12), li("Candy", 8)], R);
  assert.equal(r.status, "rejected");
  assert.equal(r.approvedAmount, 0);
});

// ---------- weekend ----------

test("weekend: flag by default", () => {
  const r = evaluate({ amount: 30, merchant: "Joe's Pizza", category: "restaurant", timestamp: SAT }, [], R);
  assert.equal(r.status, "flagged");
  assert.equal(r.allowed, false);
  assert.match(r.flags[0], /Weekend/);
});

test("weekend: reject mode", () => {
  const r = evaluate({ amount: 30, merchant: "Joe's Pizza", category: "restaurant", timestamp: SAT }, [], with_({ weekend: "reject" }));
  assert.equal(r.status, "rejected");
  assert.equal(r.excluded[0].kind, "weekend");
});

test("weekend: waived on trips", () => {
  const r = evaluate({ amount: 30, merchant: "Portillo's", category: "restaurant", timestamp: SAT, ...CHI }, [], R, { homeCity: "nyc", tripDay: "middle" });
  assert.equal(r.status, "approved");
});

test("weekend: allow mode", () => {
  const r = evaluate({ amount: 30, merchant: "Joe's Pizza", category: "restaurant", timestamp: SAT }, [], with_({ weekend: "allow" }));
  assert.equal(r.status, "approved");
});

test("weekend uses the employee's timezone", () => {
  // Sat 01:30 UTC = Fri 20:30 in New York
  const r = evaluate({ amount: 30, merchant: "Joe's Pizza", category: "restaurant", timestamp: "2026-12-05T01:30:00.000Z" }, [], R);
  assert.equal(r.status, "approved");
});

// ---------- receipt thresholds ----------

test("receipt required over threshold when no items", () => {
  const r = evaluate({ amount: 140, merchant: "Keens Steakhouse", category: "restaurant", timestamp: TUE }, [], with_({ categories: R.categories.map((c) => ({ ...c, limit: null })) }));
  assert.equal(r.status, "flagged");
  assert.equal(r.needsReceipt, true);
  assert.equal(r.approvedAmount, 140);
});

test("receipt not required at or under threshold, or when attached", () => {
  assert.equal(evaluate({ amount: 75, merchant: "Staples", category: "office_supplies", timestamp: TUE }, [], R).needsReceipt, false);
  assert.equal(evaluate({ amount: 95, merchant: "Staples", category: "office_supplies", timestamp: TUE }, [], R, { hasReceipt: true }).status, "approved");
});

// ---------- uncategorized ----------

test("uncategorized: reject / flag / allow", () => {
  const tx = { amount: 15.49, merchant: "Netflix", category: "subscription", timestamp: TUE };
  assert.equal(evaluate(tx, [], R).status, "rejected");
  assert.equal(evaluate(tx, [], with_({ uncategorized: "flag" })).status, "flagged");
  assert.equal(evaluate(tx, [], with_({ uncategorized: "allow" })).status, "approved");
});

// ---------- result contract (agent C reads allowed + reason) ----------

test("result always carries allowed, reason and a money-safe amount", () => {
  const r = evaluate({ amount: 33.333, merchant: "CVS Pharmacy", category: "pharmacy", timestamp: TUE }, [], R);
  assert.equal(typeof r.allowed, "boolean");
  assert.equal(typeof r.reason, "string");
  assert.equal(r.approvedAmount, 33.33);
});

// ---------- schema + lint ----------

test("v1 rule docs still parse with defaults filled in", () => {
  const v1 = { categories: [{ name: "meals", keywords: ["restaurant"], limit: 75, limitType: "per_day" }], exclusions: [{ label: "alcohol", keywords: ["beer"] }] };
  const p = PolicyRules.parse(v1);
  assert.equal(p.weekend, "allow");
  assert.equal(p.uncategorized, "reject");
  assert.deepEqual(p.personalItems, []);
});

test("default policy text lints clean", () => {
  assert.deepEqual(lintPolicy(DEFAULT_POLICY_TEXT, R), []);
});

test("lint flags vague words, dropped amounts and missing units", () => {
  const rules: Rules = { ...R, dailyTotal: null, categories: [{ name: "lodging", keywords: ["hotel", "inn", "suites"], limit: 250, limitType: "per_transaction", perDiem: null, market: null }] };
  const w = lintPolicy("Hotels under $250. Keep dinners reasonable. Max $500 per day.", rules).map((x) => x.message).join("\n");
  assert.match(w, /reasonable/);
  assert.match(w, /\$500 in the policy didn't turn into a rule/);
  assert.match(w, /per night or per stay/);
});

// ---------- local compiler (no Gemini) ----------

import { compileLocally } from "../local-compile";

test("local compiler reads the default policy into the same limits", () => {
  const { rules } = compileLocally(DEFAULT_POLICY_TEXT);
  const lim = Object.fromEntries(rules.categories.map((c) => [c.name, [c.limit, c.limitType, c.perDiem, c.market]]));
  assert.deepEqual(lim, {
    meals: [75, "per_day", "meals", null],
    lodging: [250, "per_night", "lodging", "hotel"],
    transport: [60, "per_transaction", null, null],
    supplies: [100, "per_transaction", null, null],
    airfare: [null, "per_transaction", null, "flight"],
  });
  assert.equal(rules.marketCheckPct, 25);
  assert.deepEqual(rules.exclusions.map((x) => x.label).sort(), ["alcohol", "gift cards", "tobacco"]);
  assert.equal(rules.personalItems.length, DEFAULT_RULES.personalItems.length);
  assert.equal(rules.dailyTotal, 500);
  assert.equal(rules.tripTotal, 2000);
  assert.equal(rules.perDiem, true);
  assert.equal(rules.weekend, "flag");
  assert.equal(rules.weekendOkOnTrips, true);
  assert.equal(rules.receiptRequiredOver, 75);
});

test("local compiler: edits change the rules", () => {
  const { rules } = compileLocally("Meals $40 per meal. Hotels $300/night. Weekends are not reimbursed. Receipts over $25.");
  assert.equal(rules.categories.find((c) => c.name === "meals")?.limit, 40);
  assert.equal(rules.categories.find((c) => c.name === "lodging")?.limit, 300);
  assert.equal(rules.weekend, "reject");
  assert.equal(rules.receiptRequiredOver, 25);
  assert.deepEqual(rules.exclusions, []);
  assert.equal(rules.perDiem, false);
});

test("compilePolicy without a key uses the local compiler, never crashes", async () => {
  const { compilePolicy } = await import("../compile");
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const r = await compilePolicy("Meals $50/day. No alcohol.");
    assert.equal(r.source, "local");
    assert.equal(r.rules.categories[0].limit, 50);
    const junk = await compilePolicy("lorem ipsum");
    assert.equal(junk.source, "fallback");
    assert.deepEqual(junk.rules, DEFAULT_RULES);
  } finally {
    if (saved) process.env.GEMINI_API_KEY = saved;
  }
});

// ---------- market fairness (Nimble) ----------

test("market fairness: hotel close to market is fair and says so", () => {
  const r = evaluate(
    { amount: 312, merchant: "Hilton Chicago", category: "hotel", timestamp: TUE, ...CHI },
    [],
    with_({ perDiem: false, categories: R.categories.map((c) => (c.name === "lodging" ? { ...c, limit: 400 } : c)) }),
    { hasReceipt: true, market: { kind: "hotel", perUnit: 289, units: 1, label: "Chicago hotel", source: "estimate" } },
  );
  assert.equal(r.status, "approved");
  assert.equal(r.fairness?.verdict, "fair");
  assert.equal(r.fairness?.pct, 8);
  assert.equal(r.fairness?.paidPerUnit, 312);
});

test("market fairness: flight way above market gets flagged with the reason", () => {
  const r = evaluate(
    { amount: 640, merchant: "Delta Air Lines", category: "airline", timestamp: TUE, ...NYC },
    [],
    R,
    { hasReceipt: true, market: { kind: "flight", perUnit: 420, units: 1, label: "NYC → Chicago", source: "nimble" } },
  );
  assert.equal(r.status, "flagged");
  assert.equal(r.fairness?.verdict, "high");
  assert.equal(r.fairness?.pct, 52);
  assert.match(r.flags.join(" "), /52% above the NYC → Chicago market rate \(\$420\.00\)/);
});

test("market fairness: multi-night hotel compares per night, off when pct is null", () => {
  const ctx = { hasReceipt: true, market: { kind: "hotel" as const, perUnit: 200, units: 3, label: "NYC hotel", source: "estimate" as const } };
  const tx = { amount: 900, merchant: "Marriott Times Square", category: "hotel", timestamp: TUE, ...NYC };
  const on = evaluate(tx, [], with_({ perDiem: false, dailyTotal: null }), ctx);
  assert.equal(on.fairness?.paidPerUnit, 300);
  assert.equal(on.fairness?.verdict, "high");
  const off = evaluate(tx, [], with_({ perDiem: false, dailyTotal: null, marketCheckPct: null }), ctx);
  assert.equal(off.fairness?.verdict, "fair");
  assert.ok(!off.flags.some((f) => /market/.test(f)));
});

test("market fairness: no market price means no fairness block", () => {
  const r = evaluate({ amount: 200, merchant: "Hilton", category: "hotel", timestamp: TUE, ...NYC }, [], R, { hasReceipt: true });
  assert.equal(r.fairness, null);
});
