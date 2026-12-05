// Archil decision time machine: snapshot -> replay must give the exact same decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES as R } from "../defaults";
import { evaluate } from "../engine";
import { DecisionSnapshot, diffResults, getDecision, listDecisions, recordDecision, replayDecision } from "../timemachine";
import type { PolicyContext } from "../types";

delete process.env.ARCHIL_API_KEY;
delete process.env.MONGODB_URI;

const tx = { id: "tx_dinner", employeeId: "emp_maya", amount: 54, merchant: "Joe's Bistro", category: "restaurant", timestamp: "2026-12-01T23:30:00.000Z", lat: 40.7549, lng: -73.984 };
const items = [
  { name: "Burger", quantity: 1, price: 22 },
  { name: "Salmon", quantity: 1, price: 20 },
  { name: "Beer", quantity: 2, price: 12 },
];
const ctx: PolicyContext = { timezone: "America/New_York", homeCity: "nyc", spentToday: 0, spentTodayByCategory: {}, hasReceipt: true };

test("time machine: snapshot holds the full context and replays to the identical decision", async () => {
  const result = evaluate(tx, items, R, ctx);
  assert.equal(result.approvedAmount, 42);
  const idx = await recordDecision({ tx, items, rules: R, ctx, result, origin: "demo", score: { tier: "work", confidence: 0.93 }, calendar: { title: "Client dinner · Acme" } });
  assert.ok(idx);
  assert.equal(idx.storage.provider, "mock");
  assert.match(idx.storage.key, /^exreim\/decisions\/2026-12-01\/dec_[0-9a-f]{16}\.json$/);

  const got = await getDecision(idx.id);
  assert.ok(got);
  assert.ok(DecisionSnapshot.safeParse(got.snapshot).success);
  assert.deepEqual(got.snapshot.items, items);
  assert.deepEqual(got.snapshot.calendar, { title: "Client dinner · Acme" });

  const rep = await replayDecision(idx.id, R);
  assert.ok(rep);
  assert.equal(rep.match, true);
  assert.deepEqual(rep.diffs, []);
  assert.equal(rep.replayed.approvedAmount, 42);
  assert.equal(rep.sameEngine, true);
  assert.equal(rep.today, null); // same policy version, nothing to compare
  assert.ok((await listDecisions()).some((d) => d.id === idx.id));
});

test("time machine: replay under today's policy shows what would change", async () => {
  const result = evaluate(tx, items, R, ctx);
  const idx = await recordDecision({ tx, items, rules: R, ctx, result, origin: "demo" });
  const looser = { ...R, exclusions: R.exclusions.filter((x) => x.label !== "alcohol") };
  const rep = await replayDecision(idx!.id, looser);
  assert.equal(rep?.match, true); // the original still replays exactly
  assert.equal(rep?.today?.result.approvedAmount, 54);
  assert.ok(rep?.today?.diffs.some((d) => d.field === "approved" && d.then === "42.00" && d.now === "54.00"));
});

test("time machine: a tampered snapshot is caught by the diff", () => {
  const a = evaluate(tx, items, R, ctx);
  const b = { ...a, approvedAmount: 54 };
  assert.deepEqual(diffResults(a, b).map((d) => d.field), ["approved"]);
});
