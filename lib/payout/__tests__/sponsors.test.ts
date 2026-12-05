// run: npx tsx --test lib/payout/__tests__/*.test.ts
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { POST as sms } from "@/app/api/sms/route";
import { usd } from "@/lib/notify/messages";
import { exportToMonk, setMonkFetch, type MonkRecord } from "@/lib/sponsors/monk";
import { setup, MAYA, twilioRequest, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});

test("money always formats as $1,234.56", () => {
  assert.equal(usd(1234.5), "$1,234.50");
  assert.equal(usd(0.1 + 0.2), "$0.30");
  assert.equal(usd(1_000_000), "$1,000,000.00");
});

test("every paid reimbursement syncs to Monk (mock) and the ledger explains each step", async () => {
  await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));

  const row = h.payouts()[0];
  assert.equal(row.monk?.status, "mocked");
  assert.equal(row.monk?.recordId, `monk_mock_${row.id}`);

  const [rec] = h.db.collection("monk_exports").rows as unknown as MonkRecord[];
  assert.equal(rec.externalId, row.id);
  assert.equal(rec.direction, "payable");
  assert.equal(rec.amount, 23);
  assert.equal(rec.counterparty.name, "Maya Chen");
  assert.equal(rec.payment.reference, "pi_1");

  const steps = row.history.map((e) => e.status);
  assert.deepEqual(steps, ["pending", "paying", "paid", "paid"]);
  assert.ok(row.history.every((e) => e.note.length > 0 && e.at));
  assert.match(row.history.at(-1)!.note, /synced to Monk/);
});

test("partial payouts send Monk the excluded amount as a non-reimbursable line", async () => {
  await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 54 });
  await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));
  h.setReceipt({ total: 54, items: [{ name: "Burger", quantity: 1, price: 42 }, { name: "Beer", quantity: 2, price: 12 }] });
  await sms(twilioRequest({ From: MAYA.phone, Body: "", NumMedia: "1", MediaUrl0: "https://api.twilio.com/m/1" }));

  const [rec] = h.db.collection("monk_exports").rows as unknown as MonkRecord[];
  assert.equal(rec.amount, 42);
  assert.equal(rec.requestedAmount, 54);
  assert.deepEqual(rec.lines.map((l) => [l.amount, l.reimbursable]), [[42, true], [12, false]]);
});

const record = (): MonkRecord => ({
  externalId: "po_test",
  type: "expense_reimbursement",
  direction: "payable",
  status: "paid",
  counterparty: { id: "e", name: "Maya" },
  amount: 10,
  requestedAmount: 10,
  currency: "USD",
  category: "meals",
  merchant: "x",
  memo: "m",
  lines: [],
  payment: { rail: "stripe", paidAt: new Date().toISOString() },
  source: "instant-reimbursement-agent",
});

test("live Monk export retries 5xx with the same idempotency key", async () => {
  process.env.MONK_EXPORT_URL = "https://monk.example/finance-records";
  process.env.MONK_API_KEY = "k";
  const calls: { key: string | null; auth: string | null }[] = [];
  setMonkFetch(async (_url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({ key: headers.get("idempotency-key"), auth: headers.get("authorization") });
    if (calls.length === 1) return new Response("busy", { status: 503 });
    return Response.json({ id: "monk_123" });
  });
  const out = await exportToMonk(record());
  assert.equal(out.status, "exported");
  assert.equal(out.recordId, "monk_123");
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.key === "po_test" && c.auth === "Bearer k"));
});

test("Monk failure is recorded, never thrown; 4xx isn't retried", async () => {
  process.env.MONK_EXPORT_URL = "https://monk.example/finance-records";
  process.env.MONK_API_KEY = "k";
  let n = 0;
  setMonkFetch(async () => {
    n++;
    return new Response("nope", { status: 400 });
  });
  const out = await exportToMonk(record());
  assert.equal(out.status, "failed");
  assert.equal(n, 1);
});

test("invalid Monk record is rejected by zod before any request", async () => {
  const out = await exportToMonk({ ...record(), amount: -5 });
  assert.equal(out.status, "failed");
  assert.match(out.error ?? "", /invalid record/);
});

test("webhook refuses media urls that aren't twilio's (no SSRF)", async () => {
  await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 30 });
  await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));
  let fetched = 0;
  const { setDeps } = await import("../deps");
  setDeps({ fetchMedia: async () => { fetched++; return { data: Buffer.from(""), mimeType: "image/jpeg" }; } });
  await sms(twilioRequest({ From: MAYA.phone, Body: "", NumMedia: "1", MediaUrl0: "http://169.254.169.254/latest/meta-data" }));
  await sms(twilioRequest({ From: MAYA.phone, Body: "", NumMedia: "1", MediaUrl0: "https://evil.example/x.jpg" }));
  assert.equal(fetched, 0);
  assert.equal(h.stripeCalls.length, 0);
});
