import assert from "node:assert/strict";
import { test } from "node:test";
import { commitmentOf, mockKey, open, seal, type PrivateDetails } from "../oasis-seal";
import { redactTransaction, sealLocally, PRIVATE_MERCHANT } from "../oasis";

const details: PrivateDetails = {
  merchant: "CVS/PHARMACY #01234", category: "pharmacy", lat: 40.75, lng: -73.98, timestamp: "2026-12-04T18:05:00.000Z",
  amount: 21.37, score: 0.11, reason: "pharmacy is usually personal", signals: [],
};

test("oasis: seal round-trips for the right employee", () => {
  const s = seal(details, "emp_maya", mockKey("emp_maya"), { mode: "mock" });
  assert.equal(s.commitment, commitmentOf(details));
  assert.ok(!s.ct.includes("CVS"));
  assert.deepEqual(open(s, "emp_maya", mockKey("emp_maya")), details);
});

test("oasis: another employee's key or a tampered blob fails", () => {
  const s = seal(details, "emp_maya", mockKey("emp_maya"), { mode: "mock" });
  assert.throws(() => open(s, "emp_priya", mockKey("emp_priya")));
  assert.throws(() => open({ ...s, keyId: "sealing-v1:emp_priya" }, "emp_priya", mockKey("emp_priya")));
  const bytes = Buffer.from(s.ct, "base64");
  bytes[0] ^= 1;
  assert.throws(() => open({ ...s, ct: bytes.toString("base64") }, "emp_maya", mockKey("emp_maya")));
});

test("oasis: redaction keeps amount + date only", () => {
  const tx = { id: "t", employeeId: "emp_maya", merchant: "CVS", category: "pharmacy", amount: 21.37, timestamp: details.timestamp, lat: 40.75, lng: -73.98, status: "personal" as const };
  const r = redactTransaction(tx);
  assert.deepEqual([r.merchant, r.category, r.lat, r.lng, r.amount, r.timestamp], [PRIVATE_MERCHANT, "personal", 0, 0, 21.37, details.timestamp]);
  const sealed = sealLocally(tx, { score: 0.1, reason: "x", signals: [] });
  assert.equal(open(sealed, "emp_maya", mockKey("emp_maya")).merchant, "CVS");
});
