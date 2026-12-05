/**
 * End-to-end: seed -> charge -> score -> text (mocked) -> Y reply -> payout -> dashboard shows paid.
 * Also covers the manager approval path and a personal charge being ignored.
 *
 *   npm run e2e                                  # in-process route handlers, needs MONGODB_URI
 *   E2E_BASE_URL=https://<preview>.vercel.app npm run e2e   # over HTTP against a deploy (same db)
 *
 * Twilio and Stripe keys are removed for the run so nothing real is sent.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
for (const k of ["TWILIO_SID", "TWILIO_TOKEN", "TWILIO_NUMBER", "STRIPE_SECRET_KEY"]) delete process.env[k];

import assert from "node:assert/strict";
import { z } from "zod";
import { collections, getClient, getDb } from "../lib/db";
import { seedDatabase } from "../lib/seed";
import { buildSimulation } from "../lib/simulate";
import { getDashboardData } from "../lib/dashboard";
import { approvePayout } from "../lib/payout/approve";

const BASE = process.env.E2E_BASE_URL?.replace(/\/$/, "");
const MAYA = "+15555550101";

const ChargeResponse = z.object({
  transaction: z.object({ id: z.string(), status: z.string() }),
  score: z.object({ tier: z.enum(["work", "unsure", "personal"]), score: z.number(), reason: z.string() }),
  action: z.string(),
});

async function postCharge(body: unknown) {
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  let res: Response;
  if (BASE) res = await fetch(`${BASE}/api/charge`, init);
  else {
    const { POST } = await import("../app/api/charge/route");
    res = await POST(new Request("http://e2e.local/api/charge", init));
  }
  const json: unknown = await res.json();
  assert.equal(res.status, 200, `charge failed: ${JSON.stringify(json)}`);
  return ChargeResponse.parse(json);
}

async function postSms(from: string, text: string) {
  const form = new URLSearchParams({ From: from, Body: text });
  const init = { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() };
  let res: Response;
  if (BASE) res = await fetch(`${BASE}/api/sms`, init);
  else {
    const { POST } = await import("../app/api/sms/route");
    res = await POST(new Request("http://e2e.local/api/sms", init));
  }
  assert.equal(res.status, 200, `sms webhook returned ${res.status}`);
}

let step = 0;
const ok = (msg: string) => console.log(`  ✓ ${++step}. ${msg}`);

async function main() {
  const t0 = Date.now();
  console.log(`e2e ${BASE ? `against ${BASE}` : "in-process"}\n`);

  // 1. seed
  const seeded = await seedDatabase(await getDb());
  assert.ok(seeded.transactions > 100);
  const c = await collections();
  const sim = buildSimulation();
  await c.calendar.insertMany(sim.events.map((e) => ({ ...e })));
  await c.receipts.insertMany(sim.receipts.map((r) => ({ ...r })));
  ok(`seeded ${seeded.transactions} charges + today's calendar/receipts`);

  const byMerchant = (m: string) => {
    const ch = sim.charges.find((x) => x.merchant === m);
    assert.ok(ch, `no sim charge for ${m}`);
    return ch;
  };

  // 2. fire an ambiguous charge: client dinner on the calendar
  const dinner = await postCharge(byMerchant("Keens Steakhouse"));
  assert.equal(dinner.score.tier, "unsure", `expected unsure, got ${dinner.score.tier} (${dinner.score.score})`);
  assert.equal(dinner.action, "texted");
  ok(`charge scored "unsure" (${dinner.score.score}): ${dinner.score.reason}`);

  // 3. text went out (mocked) and is logged
  const asked = await c.messages.findOne({ to: MAYA, body: /Work expense\? Reply Y or N/ });
  assert.ok(asked, "no work-check text logged");
  assert.equal(asked.mocked, true);
  ok(`text sent (mock): "${asked.body}"`);

  // 4. employee replies Y
  await postSms(MAYA, "Y");
  const fb = await c.feedback.findOne({ transactionId: dinner.transaction.id });
  assert.equal(fb?.answer, "work");
  ok("Y reply recorded as feedback");

  // 5. payout happened, capped by policy (meals $75/day)
  const tx = await c.transactions.findOne({ id: dinner.transaction.id });
  const dec = await c.decisions.findOne({ transactionId: dinner.transaction.id });
  const po = await c.payouts.findOne({ transactionId: dinner.transaction.id });
  assert.equal(tx?.status, "paid", `tx status ${tx?.status}`);
  assert.ok(dec?.paidAt && dec.amountPaid != null);
  assert.equal(dec.amountPaid, 75);
  assert.equal(po?.status, "paid");
  const paidText = await c.messages.findOne({ to: MAYA, body: /^Paid back \$75\.00/ });
  assert.ok(paidText, "no paid-back text");
  ok(`paid back ${dec.amountPaid.toFixed(2)} of ${dinner.transaction.id} (policy cap), payout ${po.id}`);

  // 6. dashboard shows it
  const dash = await getDashboardData({ employeeId: "emp_maya" });
  const row = dash.feed.find((r) => r.id === dinner.transaction.id);
  assert.ok(row?.paidAt, "feed row not paid");
  assert.ok(dash.stats.paidToday >= 75, `paidToday ${dash.stats.paidToday}`);
  assert.ok(dash.stats.questionsAsked >= 1);
  ok(`dashboard: feed row paid, paid back today ${dash.stats.paidToday.toFixed(2)}, ${dash.stats.questionsAsked} question(s)`);

  // 7. big work charge -> held -> manager approves
  const hotel = await postCharge(byMerchant("Omni Parker House"));
  assert.equal(hotel.score.tier, "work");
  const held = await c.transactions.findOne({ id: hotel.transaction.id });
  assert.equal(held?.status, "needs_approval");
  assert.ok((await getDashboardData()).approvals.some((a) => a.id === hotel.transaction.id));
  const approved = await approvePayout(hotel.transaction.id);
  assert.ok(approved.ok && approved.status === "paid", JSON.stringify(approved));
  assert.equal((await c.transactions.findOne({ id: hotel.transaction.id }))?.status, "paid");
  const again = await approvePayout(hotel.transaction.id);
  assert.equal(again.ok, false, "double approve must not pay twice");
  ok(`work charge held for approval, approved once (${approved.amount.toFixed(2)}), double-approve blocked`);

  // 8. personal charge is ignored, nothing paid
  const netflix = await postCharge(byMerchant("Netflix"));
  assert.equal(netflix.score.tier, "personal");
  assert.equal(await c.payouts.countDocuments({ transactionId: netflix.transaction.id }), 0);
  ok("personal charge ignored, no payout");

  console.log(`\nall ${step} steps passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main()
  .catch((err) => {
    console.error("\n✗ e2e failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await (await getClient()).close();
  });
