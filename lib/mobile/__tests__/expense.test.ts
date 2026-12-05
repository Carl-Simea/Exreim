import assert from "node:assert/strict";
import { test } from "node:test";
import { MAYA, setup } from "@/lib/payout/__tests__/harness";
import { startReimbursement } from "@/lib/payout/reimburse";
import { scanReceipt, submitExpense, waitingReceipts, type ExpenseInput } from "../expense";

const base: ExpenseInput = {
  requestId: "req-00000001",
  employeeId: MAYA.id,
  merchant: "Staples",
  category: "office_supplies",
  items: [{ name: "Copy paper", quantity: 1, price: 20 }],
  tax: 0,
  tip: 0,
};

async function harness() {
  const h = setup();
  await h.db.collections().employees.insertOne({ ...MAYA });
  return h;
}

test("cash never auto-pays, even when small", async () => {
  const h = await harness();
  const r = await submitExpense(base);
  assert.ok(r.ok);
  assert.equal(r.status, "needs_approval");
  assert.equal(h.stripeCalls.length, 0);
  const again = await submitExpense(base);
  assert.ok(again.ok);
  assert.equal(again.status, "duplicate");
});

test("edited card receipt goes to a manager", async () => {
  const h = await harness();
  const tx = { id: "tx_1", employeeId: MAYA.id, merchant: "CVS Pharmacy", category: "pharmacy", amount: 30, timestamp: "2026-12-02T14:00:00.000Z", lat: 0, lng: 0, status: "work" as const };
  await h.db.collections().transactions.insertOne({ ...tx });
  await startReimbursement(tx, MAYA);
  assert.equal((await waitingReceipts(MAYA.id)).length, 1);
  const scan = await scanReceipt(MAYA.id, Buffer.from("x"), "image/jpeg");
  assert.ok(scan.ok);
  const r = await submitExpense({ ...base, requestId: "req-00000002", transactionId: tx.id, scanId: scan.scanId, merchant: tx.merchant, items: [{ name: "Copy paper", quantity: 1, price: 30 }] });
  assert.ok(r.ok);
  assert.equal(r.status, "needs_approval");
  assert.ok(r.review.includes("edited by employee"));
  assert.equal(h.stripeCalls.length, 0);
  assert.equal((await waitingReceipts(MAYA.id)).length, 0);
});

test("receipt that does not match the card charge is refused", async () => {
  const h = await harness();
  const tx = { id: "tx_2", employeeId: MAYA.id, merchant: "CVS Pharmacy", category: "pharmacy", amount: 30, timestamp: "2026-12-02T14:00:00.000Z", lat: 0, lng: 0, status: "work" as const };
  await h.db.collections().transactions.insertOne({ ...tx });
  await startReimbursement(tx, MAYA);
  const r = await submitExpense({ ...base, requestId: "req-00000003", transactionId: tx.id, items: [{ name: "TV", quantity: 1, price: 900 }] });
  assert.equal(r.ok, false);
  assert.equal((await waitingReceipts(MAYA.id)).length, 1);
});
