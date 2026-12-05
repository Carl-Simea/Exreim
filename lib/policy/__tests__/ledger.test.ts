// run: npx tsx --test lib/policy/__tests__/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_RULES as R } from "../defaults";
import { detectTrips, runLedger, summarize, type LedgerTx } from "../ledger";
import { RUNNER_JS } from "../sandbox/runner.generated";
import { parseGsaRates } from "../../sponsors/nimble";

const NYC = { lat: 40.7549, lng: -73.984 };
const LGA = { lat: 40.7769, lng: -73.874 };
const CHI = { lat: 41.8789, lng: -87.6359 };
const emp = { emp_maya: { homeCity: "nyc" as const, timezone: "America/New_York" } };

let n = 0;
const tx = (ts: string, merchant: string, category: string, amount: number, where = NYC): LedgerTx => ({
  id: `t${++n}`,
  employeeId: "emp_maya",
  timestamp: ts,
  merchant,
  category,
  amount,
  ...where,
});

// Tue Nov 17 - Thu Nov 19 2026 Chicago trip
const trip = [
  tx("2026-11-17T10:40:00Z", "Uber", "rideshare", 42.18, NYC), // 5:40am NY, to LGA
  tx("2026-11-17T11:15:00Z", "Hudson News", "convenience", 8.47, LGA),
  tx("2026-11-17T18:40:00Z", "Portillo's", "restaurant", 17.25, CHI),
  tx("2026-11-18T01:50:00Z", "Au Cheval", "restaurant", 66.8, CHI), // Tue 7:50pm CHI
  tx("2026-11-18T13:30:00Z", "Starbucks", "coffee", 7.95, CHI),
  tx("2026-11-19T03:40:00Z", "RPM Steak", "restaurant", 612.5, CHI), // Wed 9:40pm CHI
  tx("2026-11-19T17:00:00Z", "Hilton Chicago", "hotel", 687.42, CHI),
];

test("trip detection: consecutive away days, first/middle/last", () => {
  const trips = detectTrips(trip, emp.emp_maya);
  assert.deepEqual([...trips.keys()].sort(), ["2026-11-17", "2026-11-18", "2026-11-19"]);
  assert.equal(trips.get("2026-11-17")?.day, "first");
  assert.equal(trips.get("2026-11-18")?.day, "middle");
  assert.equal(trips.get("2026-11-19")?.day, "last");
  assert.equal(trips.get("2026-11-18")?.city, "chicago");
  assert.equal(trips.get("2026-11-19")?.nights, 2);
});

test("ledger: per diem meals accumulate per day, lodging × nights", () => {
  const rows = runLedger(trip, { rules: { ...R, receiptRequiredOver: null }, employees: emp });
  const by = Object.fromEntries(rows.map((r) => [r.tx.merchant, r.result]));
  // Tue (first day, 75% of $92 = $69): 8.47 + 17.25 + 66.80 = 92.52 -> Au Cheval trimmed to 69 - 25.72 = 43.28
  assert.equal(by["Au Cheval"].approvedAmount, 43.28);
  assert.equal(by["Au Cheval"].perDiemCity, "chicago");
  // Wed (middle, $92): starbucks 7.95 then RPM capped at 84.05
  assert.equal(by["RPM Steak"].approvedAmount, 84.05);
  // Hilton: $237 × 2 nights
  assert.equal(by["Hilton Chicago"].approvedAmount, 474);
  // the 5:40am Uber from home counts as a trip day charge
  assert.equal(rows[0].tripId, "2026-11-17");
});

test("ledger: daily total accumulates across categories", () => {
  const day = [
    tx("2026-12-01T15:00:00Z", "Staples", "office_supplies", 95),
    tx("2026-12-01T16:00:00Z", "Staples", "office_supplies", 95),
    tx("2026-12-01T17:00:00Z", "Staples", "office_supplies", 95),
    tx("2026-12-01T18:00:00Z", "Staples", "office_supplies", 95),
    tx("2026-12-01T19:00:00Z", "Staples", "office_supplies", 95),
    tx("2026-12-01T20:00:00Z", "Staples", "office_supplies", 95),
  ];
  const rows = runLedger(day, { rules: { ...R, receiptRequiredOver: null }, employees: emp });
  assert.equal(rows[5].result.approvedAmount, 25); // 500 - 5×95
  assert.equal(summarize(rows).paid, 500);
});

test("ledger: trip total caps the trip", () => {
  const rows = runLedger(trip, { rules: { ...R, tripTotal: 200, receiptRequiredOver: null }, employees: emp });
  const paid = rows.filter((r) => r.result.allowed).reduce((s, r) => s + r.result.approvedAmount, 0);
  assert.ok(paid <= 200.001, `paid ${paid}`);
  assert.ok(rows.some((r) => r.result.excluded.some((e) => /trip max \$200/.test(e.reason))));
});

test("ledger: live per diem rates override the table", () => {
  const rows = runLedger(trip, {
    rules: { ...R, receiptRequiredOver: null, dailyTotal: null },
    employees: emp,
    perDiemRates: { chicago: { lodging: 300, meals: 100, source: "nimble" } },
  });
  assert.equal(rows.find((r) => r.tx.merchant === "Hilton Chicago")?.result.approvedAmount, 600);
});

test("summary totals add up", () => {
  const rows = runLedger(trip, { rules: R, employees: emp });
  const s = summarize(rows);
  assert.equal(s.count, rows.length);
  assert.equal(s.approved.count + s.partial.count + s.flagged.count + s.rejected.count, s.count);
  assert.equal(Math.round((s.approved.amount + s.partial.amount) * 100), Math.round(s.paid * 100));
});

test("Archil sandbox runner bundle gives identical results to the app", () => {
  const dir = mkdtempSync(join(tmpdir(), "runner-"));
  writeFileSync(join(dir, "runner.mjs"), RUNNER_JS);
  writeFileSync(join(dir, "job.json"), JSON.stringify({ rules: R, charges: trip, employees: emp, items: {}, include: null }));
  const out = JSON.parse(execFileSync(process.execPath, [join(dir, "runner.mjs"), join(dir, "job.json")], { encoding: "utf8" }));
  const local = runLedger(trip, { rules: R, employees: emp });
  assert.deepEqual(out.summary, summarize(local));
  assert.deepEqual(out.rows.map((r: { approvedAmount: number }) => r.approvedAmount), local.map((r) => r.result.approvedAmount));
});

test("Nimble: GSA per diem JSON is parsed by code, junk is refused", () => {
  const gsa = {
    rates: [{ rate: [{ city: "Chicago", meals: 92, standardRate: "false", months: { month: Array.from({ length: 12 }, (_, i) => ({ value: 150 + i * 10, number: i + 1 })) } }] }],
  };
  const page = `<html><body><pre>${JSON.stringify(gsa).replace(/"/g, "&quot;")}</pre></body></html>`;
  assert.deepEqual(parseGsaRates(page, "chicago", new Date("2026-03-15")), { lodging: 170, meals: 92 });
  assert.equal(parseGsaRates("<html>blocked</html>", "chicago"), null);
  const silly = { rates: [{ rate: [{ city: "Chicago", meals: 5000, months: { month: [{ value: 9, number: 3 }] } }] }] };
  assert.equal(parseGsaRates(JSON.stringify(silly), "chicago", new Date("2026-03-15")), null);
});
