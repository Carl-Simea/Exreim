// End-to-end through the real route handlers, with twilio/stripe/gemini/mongo faked.
// run: npx tsx --test lib/payout/__tests__/*.test.ts
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import twilio from "twilio";
import { POST as sms } from "@/app/api/sms/route";
import { POST as charge } from "@/app/api/charge/route";
import { GET as listApprovals, POST as approve } from "@/app/api/approve/route";
import { setup, MAYA, MANAGER_PHONE, NOW, twilioRequest, jsonRequest, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});

const reply = (Body: string, extra: Record<string, string> = {}) => sms(twilioRequest({ From: MAYA.phone, Body, ...extra }));
const managerSays = (Body: string) => sms(twilioRequest({ From: MANAGER_PHONE, Body }));
const photo = () => reply("", { NumMedia: "1", MediaUrl0: "https://api.twilio.com/media/ME1", MediaContentType0: "image/jpeg" });

// ---------- employee Y / N ----------

test("Y on a small, non-mixed charge pays in full and texts it", async () => {
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  const res = await reply("Y");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<Response>/);
  assert.equal(h.tx(tx.id).status, "paid");
  assert.equal(h.lastTextTo(MAYA.phone), "Paid back $23.00 for Uber. https://pay.stripe.com/receipts/pi_1");
  assert.equal(h.db.collection("feedback").rows[0].answer, "work");
  assert.ok(h.db.collection("decisions").rows[0].paidAt);
});

test("double Y pays once", async () => {
  await h.addTx({ amount: 23 });
  await Promise.all([reply("Y"), reply("yes")]);
  await reply("Y");
  assert.equal(h.stripeCalls.length, 1);
  assert.equal(h.payouts().length, 1);
});

test("N marks it personal and says so", async () => {
  const tx = await h.addTx({ merchant: "Target", category: "shopping", amount: 31 });
  await reply("n");
  assert.equal(h.tx(tx.id).status, "personal");
  assert.equal(h.lastTextTo(MAYA.phone), "Got it, marked $31.00 at Target as personal. Nothing to pay back.");
  assert.equal(h.payouts().length, 0);
});

test("anything else gets a Y/N nudge", async () => {
  await h.addTx({});
  await reply("what?");
  assert.equal(h.lastTextTo(MAYA.phone), "Reply Y if it was a work expense or N if it was personal.");
});

// ---------- receipts (MMS) ----------

test("mixed purchase: asks for receipt, then pays partial with beers excluded", async () => {
  const tx = await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 54 });
  await reply("Y");
  assert.equal(h.lastTextTo(MAYA.phone), "Got it. Snap a photo of the receipt for $54.00 at Joe's Diner and text it here.");
  assert.equal(h.stripeCalls.length, 0);

  h.setReceipt({
    total: 54,
    items: [
      { name: "Burger", quantity: 1, price: 22 },
      { name: "Salad", quantity: 1, price: 20 },
      { name: "Beer", quantity: 2, price: 12 },
    ],
  });
  await photo();
  assert.equal(h.tx(tx.id).status, "paid");
  assert.equal(h.stripeCalls[0].params.amount, 4200);
  assert.equal(
    h.lastTextTo(MAYA.phone),
    "Paid back $42.00 of $54.00, 2 beers excluded. https://pay.stripe.com/receipts/pi_1",
  );
  const policy = h.payouts()[0].policy;
  assert.ok(policy);
  assert.equal(policy.receipt, true);
  assert.equal(policy.requestedAmount, 54);
  assert.equal(policy.approvedAmount, 42);
  assert.equal(policy.category, "meals");

  // a second photo doesn't pay again
  await photo();
  assert.equal(h.stripeCalls.length, 1);
  assert.equal(h.lastTextTo(MAYA.phone), "Thanks, but there's no receipt waiting on you right now.");
});

test("over $75 needs a receipt even if not mixed; text without photo is reminded", async () => {
  await h.addTx({ merchant: "Staples", category: "office supplies", amount: 88 });
  await reply("Y");
  assert.match(h.lastTextTo(MAYA.phone)!, /Snap a photo of the receipt for \$88\.00 at Staples/);
  await reply("ok sent it");
  assert.equal(h.lastTextTo(MAYA.phone), "Still need the receipt for $88.00 at Staples. Text a photo of it here.");
  h.setReceipt({ total: 88, items: [{ name: "Printer paper", quantity: 1, price: 88 }] });
  await photo();
  assert.equal(h.lastTextTo(MAYA.phone), "Paid back $88.00 for Staples. https://pay.stripe.com/receipts/pi_1");
});

test("unreadable receipt asks again and can be retried", async () => {
  await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 30 });
  await reply("Y");
  h.setReceipt(new Error("blurry"));
  await photo();
  assert.equal(h.lastTextTo(MAYA.phone), "Couldn't read that receipt. Try another photo, flat and in good light.");
  h.setReceipt({ total: 30, items: [{ name: "Pasta", quantity: 1, price: 30 }] });
  await photo();
  assert.match(h.lastTextTo(MAYA.phone)!, /^Paid back \$30\.00 for Joe's Diner/);
});

test("receipt for a different bill is refused", async () => {
  await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 30 });
  await reply("Y");
  h.setReceipt({ total: 140, items: [] });
  await photo();
  assert.equal(h.lastTextTo(MAYA.phone), "That receipt says $140.00 but the charge at Joe's Diner was $30.00. Send the matching receipt.");
  assert.equal(h.stripeCalls.length, 0);
});

test("all-alcohol bill is not covered and says why", async () => {
  const tx = await h.addTx({ merchant: "The Tap Bar", category: "bar", amount: 24 });
  await reply("Y");
  h.setReceipt({ total: 24, items: [{ name: "IPA", quantity: 3, price: 24 }] });
  await photo();
  assert.equal(h.tx(tx.id).status, "rejected");
  assert.equal(h.lastTextTo(MAYA.phone), "$24.00 at The Tap Bar isn't covered by policy: bar isn't a covered expense type.");
  assert.equal(h.payouts()[0].status, "rejected"); // audited even with $0
  assert.equal(h.stripeCalls.length, 0);
});

// ---------- manager approvals ----------

test("policy-flagged charge (weekend) goes to the manager even under $100", async () => {
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23, timestamp: "2026-12-05T14:00:00.000Z" }); // Saturday
  await reply("Y");
  assert.equal(h.stripeCalls.length, 0);
  assert.equal(h.tx(tx.id).status, "needs_approval");
  assert.equal(h.lastTextTo(MANAGER_PHONE), "Maya requests $23.00 rideshare, approve? Y/N");
  const row = h.payouts()[0];
  assert.match(row.reason, /policy flagged: Weekend/);
  assert.deepEqual(row.policy?.flags, ["Weekend charge, needs review"]);
  await managerSays("Y");
  assert.equal(h.tx(tx.id).status, "paid");
});

async function hotelNeedingApproval() {
  const tx = await h.addTx({ merchant: "Marriott", category: "Hotel", amount: 212 });
  await reply("Y");
  h.setReceipt({ total: 212, items: [{ name: "Room 1 night", quantity: 1, price: 212 }] });
  await photo();
  return tx;
}

test("over the auto-pay limit texts the manager and the employee", async () => {
  const tx = await hotelNeedingApproval();
  assert.equal(h.tx(tx.id).status, "needs_approval");
  assert.equal(h.lastTextTo(MANAGER_PHONE), "Maya requests $212.00 hotel, approve? Y/N");
  assert.equal(h.lastTextTo(MAYA.phone), "$212.00 at Marriott needs your manager's OK. We'll text you as soon as it's decided.");
  assert.equal(h.stripeCalls.length, 0);
});

test("manager Y pays and both sides hear about it; a second Y does nothing", async () => {
  const tx = await hotelNeedingApproval();
  await managerSays("Y");
  assert.equal(h.tx(tx.id).status, "paid");
  assert.equal(h.stripeCalls.length, 1);
  assert.equal(h.lastTextTo(MANAGER_PHONE), "Approved. Maya is getting $212.00.");
  assert.equal(h.lastTextTo(MAYA.phone), "Paid back $212.00 for Marriott. https://pay.stripe.com/receipts/pi_1");
  assert.equal(h.payouts()[0].decidedBy, `sms:${MANAGER_PHONE}`);

  await managerSays("Y");
  assert.equal(h.stripeCalls.length, 1);
});

test("manager N declines and tells the employee", async () => {
  const tx = await hotelNeedingApproval();
  await managerSays("no");
  assert.equal(h.tx(tx.id).status, "rejected");
  assert.equal(h.lastTextTo(MAYA.phone), "Your manager declined $212.00 at Marriott.");
  assert.equal(h.lastTextTo(MANAGER_PHONE), "Declined $212.00 for Maya.");
  assert.equal(h.stripeCalls.length, 0);
});

test("hotel over policy is capped, then still goes to the manager", async () => {
  await h.addTx({ merchant: "Marriott", category: "Hotel", amount: 312 });
  await reply("Y");
  h.setReceipt({ total: 312, items: [{ name: "Room", quantity: 1, price: 312 }] });
  await photo();
  assert.equal(h.lastTextTo(MANAGER_PHONE), "Maya requests $250.00 hotel, approve? Y/N");
  await managerSays("Y");
  assert.equal(
    h.lastTextTo(MAYA.phone),
    "Paid back $250.00 of $312.00, lodging capped at $250.00/night. https://pay.stripe.com/receipts/pi_1",
  );
});

test("dashboard: GET lists pending, POST approve pays, double approve is a 409", async () => {
  await hotelNeedingApproval();
  const list = await (await listApprovals(jsonRequest("/api/approve", null, "GET"))).json();
  assert.equal(list.pending.length, 1);
  assert.equal(list.pending[0].employee.name, "Maya Chen");
  assert.equal(list.pending[0].transaction.merchant, "Marriott");
  const payoutId = list.pending[0].payoutId;

  const ok = await approve(jsonRequest("/api/approve", { payoutId, decision: "approve", by: "boss" }));
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.result.status, "paid");
  assert.equal(body.payout.decidedBy, "dashboard:boss");

  const dup = await approve(jsonRequest("/api/approve", { payoutId, decision: "approve" }));
  assert.equal(dup.status, 409);
  assert.equal(h.stripeCalls.length, 1);
});

test("dashboard: bad body is 400, unknown payout is 404, token is enforced when set", async () => {
  assert.equal((await approve(jsonRequest("/api/approve", { decision: "maybe" }))).status, 400);
  assert.equal((await approve(jsonRequest("/api/approve", { payoutId: "po_nope", decision: "reject" }))).status, 404);
  process.env.APPROVE_API_TOKEN = "s3cret";
  assert.equal((await approve(jsonRequest("/api/approve", { payoutId: "x", decision: "reject" }))).status, 401);
  assert.equal(
    (await approve(jsonRequest("/api/approve", { payoutId: "po_nope", decision: "reject" }, "POST", { authorization: "Bearer s3cret" }))).status,
    404,
  );
});

// ---------- webhook safety ----------

test("twilio signature is required once TWILIO_TOKEN is set", async () => {
  await h.addTx({ amount: 20 });
  process.env.TWILIO_TOKEN = "test_token";
  const params = { From: MAYA.phone, Body: "Y" };

  assert.equal((await sms(twilioRequest(params))).status, 403);
  assert.equal((await sms(twilioRequest(params, { "x-twilio-signature": "forged" }))).status, 403);
  assert.equal(h.stripeCalls.length, 0);

  const sig = twilio.getExpectedTwilioSignature("test_token", "http://localhost:3000/api/sms", params);
  assert.equal((await sms(twilioRequest(params, { "x-twilio-signature": sig }))).status, 200);
  assert.equal(h.stripeCalls.length, 1);
});

test("signature uses PUBLIC_BASE_URL when set (ngrok/vercel)", async () => {
  process.env.TWILIO_TOKEN = "test_token";
  process.env.PUBLIC_BASE_URL = "https://demo.ngrok.app/";
  const params = { From: MAYA.phone, Body: "hi" };
  const sig = twilio.getExpectedTwilioSignature("test_token", "https://demo.ngrok.app/api/sms", params);
  assert.equal((await sms(twilioRequest(params, { "x-twilio-signature": sig }))).status, 200);
});

test("rate limit: 11th text in a minute is dropped, works again later", async () => {
  for (let i = 0; i < 10; i++) await reply("huh");
  assert.equal(h.textsTo(MAYA.phone).length, 10);
  await reply("huh");
  assert.equal(h.textsTo(MAYA.phone).length, 10);
  h.advance(61_000);
  await reply("huh");
  assert.equal(h.textsTo(MAYA.phone).length, 11);
});

test("unknown numbers are ignored", async () => {
  const res = await sms(twilioRequest({ From: "+19999999999", Body: "Y" }));
  assert.equal(res.status, 200);
  assert.equal(h.sms.length, 0);
});

// ---------- /api/charge ----------

const at = (h: number) => new Date(Date.UTC(2026, 11, 2, h)).toISOString();

test("charge: personal tier is ignored", async () => {
  const res = await charge(jsonRequest("/api/charge", {
    phone: MAYA.phone, merchant: "Whole Foods", category: "grocery", amount: 64, timestamp: at(22), lat: 40.68, lng: -73.97,
  }));
  const body = await res.json();
  assert.equal(body.score.tier, "personal");
  assert.equal(body.action, "ignored");
  assert.equal(h.sms.length, 0);
});

test("charge: unsure tier texts the work check", async () => {
  await h.db.collection("calendar").insertOne({
    // no location: a calendar match alone isn't enough to auto-pay (B's v3 weights put a located meeting over the work line)
    id: "ev1", employeeId: MAYA.id, title: "Team sync", kind: "meeting",
    start: at(13), end: at(15),
  });
  const body = await (await charge(jsonRequest("/api/charge", {
    phone: MAYA.phone, merchant: "Pret", category: "coffee", amount: 9.5, timestamp: at(14),
  }))).json();
  assert.equal(body.score.tier, "unsure");
  assert.equal(body.action, "texted");
  assert.equal(h.lastTextTo(MAYA.phone), "You spent $9.50 at Pret. Work expense? Reply Y or N");
});

async function workDay() {
  await h.db.collection("calendar").insertOne({
    id: "ev2", employeeId: MAYA.id, title: "Chicago trip", kind: "travel",
    start: at(0), end: at(23), location: { lat: 40.7128, lng: -74.006, label: "Chicago" },
  });
}

test("charge: work tier pays non-mixed small charges straight away", async () => {
  await workDay();
  const body = await (await charge(jsonRequest("/api/charge", {
    phone: MAYA.phone, merchant: "Uber", category: "rideshare", amount: 18, timestamp: at(14),
  }))).json();
  assert.equal(body.score.tier, "work");
  assert.equal(body.outcome, "paid");
  assert.equal(h.lastTextTo(MAYA.phone), "Paid back $18.00 for Uber. https://pay.stripe.com/receipts/pi_1");
});

test("charge: work tier at a restaurant asks for the receipt first", async () => {
  await workDay();
  const body = await (await charge(jsonRequest("/api/charge", {
    phone: MAYA.phone, merchant: "Joe's Diner", category: "restaurant", amount: 54, timestamp: at(14),
  }))).json();
  assert.equal(body.score.tier, "work");
  assert.equal(body.outcome, "receipt_requested");
  assert.equal(h.stripeCalls.length, 0);
});

test("charge: validation, unknown phone, rate limit", async () => {
  assert.equal((await charge(jsonRequest("/api/charge", { phone: MAYA.phone }))).status, 400);
  assert.equal((await charge(jsonRequest("/api/charge", { phone: "+10000000000", merchant: "x", category: "y", amount: 1 }))).status, 404);
  // the 400 above bails before the limiter; 30 allowed per minute, the 31st is refused
  for (let i = 0; i < 30; i++) {
    await charge(jsonRequest("/api/charge", { phone: MAYA.phone, merchant: "Whole Foods", category: "grocery", amount: 1, timestamp: at(22) }));
  }
  const limited = await charge(jsonRequest("/api/charge", { phone: MAYA.phone, merchant: "x", category: "y", amount: 1 }));
  assert.equal(limited.status, 429);
});

void NOW;
