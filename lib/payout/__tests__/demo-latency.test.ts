// run: npx tsx --test lib/payout/__tests__/*.test.ts
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { POST as charge } from "@/app/api/charge/route";
import { POST as sms } from "@/app/api/sms/route";
import { GET as latency } from "@/app/api/latency/route";
import { setSmsTransport, sendSms } from "@/lib/notify/sms";
import { setStripeClient } from "../stripe";
import { payout } from "../index";
import { exportToMonk, setMonkFetch, type MonkRecord } from "@/lib/sponsors/monk";
import { summarize, type Timing } from "../timing";
import { demoReceipt } from "../demo";
import { setDeps } from "../deps";
import { setup, MAYA, twilioRequest, jsonRequest, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});
afterEach(() => {
  delete process.env.DEMO_MODE;
});

const at = (hour: number) => new Date(Date.UTC(2026, 11, 2, hour)).toISOString();

// ---------- checkout items ----------

test("checkout cart counts as the receipt: no photo asked, exclusions applied from the cart", async () => {
  await h.db.collection("calendar").insertOne({
    id: "ev", employeeId: MAYA.id, title: "Chicago trip", kind: "travel",
    start: at(0), end: at(23), location: { lat: 40.7128, lng: -74.006, label: "Chicago" },
  });
  const res = await charge(jsonRequest("/api/charge", {
    phone: MAYA.phone, merchant: "CVS Pharmacy", category: "pharmacy", amount: 21.47, timestamp: at(14),
    items: [
      { name: "Advil (24 ct)", quantity: 1, price: 9.99 },
      { name: "Poland Spring (6 pk)", quantity: 1, price: 5.49 },
      { name: "Bud Light beer (6 pk)", quantity: 1, price: 5.99 },
    ],
  }));
  const body = await res.json();
  assert.equal(typeof body.orderId, "string");
  assert.notEqual(body.score.tier, "personal");
  // whichever tier scoring picks, the cart is the receipt
  if (body.score.tier === "unsure") await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));
  assert.ok(!h.textsTo(MAYA.phone).some((t) => /Snap a photo/.test(t)));
  // agent D's policy: Advil is a personal health item, beer is banned; water is covered
  assert.equal(h.payouts()[0].amount, 5.49);
  assert.equal(h.payouts()[0].policy?.receipt, true);
  assert.match(h.lastTextTo(MAYA.phone)!, /^Paid back \$5\.49 of \$21\.47, advil \(24 ct\) excluded, bud light beer \(6 pk\) excluded\./);
});

// ---------- demo mode ----------

test("DEMO_MODE: twilio, stripe and monk all succeed instantly with real-looking ids, and nothing calls out", async () => {
  process.env.DEMO_MODE = "true";
  // real keys present: demo must still never touch the network
  process.env.TWILIO_SID = "AC1"; process.env.TWILIO_TOKEN = "t"; process.env.TWILIO_NUMBER = "+15550000000";
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  process.env.MONK_EXPORT_URL = "https://monk.example/ap"; process.env.MONK_AR_INVOICE_URL = "https://monk.example/ar"; process.env.MONK_API_KEY = "k";
  setSmsTransport(null);
  setStripeClient(null);
  let monkCalls = 0;
  setMonkFetch(async () => { monkCalls++; return Response.json({}); });

  const t0 = Date.now();
  const sent = await sendSms(MAYA.phone, "hi");
  assert.match(sent.sid, /^SM[0-9a-f]{32}$/);

  const p = await payout(MAYA.id, 12.5, { transactionId: "tx_demo" });
  assert.equal(p.status, "paid");
  assert.match(h.payouts()[0].stripeId ?? "", /^pi_3[A-Za-z0-9]{23}$/);

  const m = await exportToMonk({
    externalId: "po_x", type: "expense_reimbursement", direction: "payable", status: "paid",
    counterparty: { id: "e", name: "M" }, amount: 1, requestedAmount: 1, currency: "USD", category: "c", merchant: "m",
    memo: "", lines: [], payment: { rail: "stripe", paidAt: new Date().toISOString() }, source: "instant-reimbursement-agent",
  } satisfies MonkRecord);
  assert.equal(m.status, "mocked");
  assert.equal(monkCalls, 0);
  assert.ok(Date.now() - t0 < 500, "demo calls should be instant");
  // texts are still logged for the dashboard's phone view
  assert.equal(h.db.collection("messages").rows.at(-1)?.body, "hi");
});

// ---------- latency ----------

test("timings: system time excludes waiting on people", () => {
  const t: Timing = {
    transactionId: "tx",
    createdAt: "2026-12-02T14:00:00.000Z",
    marks: {
      charge_received: "2026-12-02T14:00:00.000Z",
      scored: "2026-12-02T14:00:00.150Z",
      work_check_sent: "2026-12-02T14:00:00.400Z",
      reply_received: "2026-12-02T14:00:30.400Z", // 30s for the human
      policy_checked: "2026-12-02T14:00:30.600Z",
      payout_sent: "2026-12-02T14:00:31.200Z",
      paid_text_sent: "2026-12-02T14:00:31.500Z",
    },
  };
  const s = summarize(t)!;
  assert.equal(s.path, "reply");
  assert.equal(s.totalMs, 31_500);
  assert.equal(s.humanMs, 30_000);
  assert.equal(s.systemMs, 1_500);
  assert.equal(s.withinBudget, true);
  assert.equal(summarize({ ...t, marks: { charge_received: t.marks.charge_received } }), null);
});

test("every stage is marked through the real routes, and /api/latency reports it", async () => {
  await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 }).then((tx) =>
    h.db.collection("timings").insertOne({ transactionId: tx.id, marks: { charge_received: new Date(Date.now()).toISOString() }, createdAt: new Date().toISOString() }),
  );
  await h.db.collection("transactions").updateOne({ merchant: "Uber" }, { $set: { status: "unsure" } });
  // work_check_sent normally comes from /api/charge; mark it so the reply wait is counted
  const [row] = h.db.collection("timings").rows as unknown as Timing[];
  row.marks.work_check_sent = row.marks.charge_received;
  h.advance(2_000); // employee takes 2s to answer
  await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));

  const timing = (h.db.collection("timings").rows as unknown as Timing[])[0];
  for (const stage of ["reply_received", "policy_checked", "payout_sent", "paid_text_sent"] as const) {
    assert.ok(timing.marks[stage], `missing ${stage}`);
  }
  const report = await (await latency(jsonRequest("/api/latency", null, "GET"))).json();
  assert.equal(report.count, 1);
  assert.equal(report.budgetMs, 5000);
  assert.equal(report.recent[0].path, "reply");
  assert.ok(report.recent[0].humanMs >= 0);
});

test("DEMO_MODE: a receipt photo is never downloaded or sent to vision, and the stand-in matches the charge", async () => {
  process.env.DEMO_MODE = "true";
  let fetched = 0;
  let parsed = 0;
  setDeps({
    fetchMedia: async () => { fetched++; throw new Error("network"); },
    parseReceipt: async () => { parsed++; return { ok: false, error: "vision down" }; },
  });
  await h.addTx({ merchant: "Keens Steakhouse", category: "restaurant", amount: 86.37 });
  await h.db.collection("transactions").updateOne({ merchant: "Keens Steakhouse" }, { $set: { status: "unsure" } });
  await sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));
  assert.match(h.lastTextTo(MAYA.phone)!, /Snap a photo/);
  await sms(twilioRequest({ From: MAYA.phone, Body: "", NumMedia: "1", MediaUrl0: "https://api.twilio.com/media/ME1", MediaContentType0: "image/jpeg" }));
  assert.equal(fetched + parsed, 0);
  const row = h.payouts()[0];
  assert.equal(row.policy?.receipt, true);
  assert.ok(Math.abs((row.policy?.requestedAmount ?? 0) - 86.37) < 0.001);

  const r = demoReceipt({ merchant: "Keens", category: "restaurant", amount: 86.37 });
  assert.equal(Math.round(r.items.reduce((s, i) => s + i.price, 0) * 100), 8637);
});
