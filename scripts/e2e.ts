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
import { usd } from "../lib/format";
import { openForEmployee, PRIVATE_MERCHANT } from "../lib/sponsors/oasis";
import { setDeps } from "../lib/payout/deps";

const BASE = process.env.E2E_BASE_URL?.replace(/\/$/, "");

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

async function postSms(from: string, text: string, mediaUrl?: string) {
  const form = new URLSearchParams({ From: from, Body: text, ...(mediaUrl ? { NumMedia: "1", MediaUrl0: mediaUrl, MediaContentType0: "image/jpeg" } : {}) });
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

  // 2. fire the whole simulated day through /api/charge, like the dashboard button does
  type Fired = { phone: string; merchant: string; amount: number; id: string; tier: string; timestamp: string };
  const fired: Fired[] = [];
  const t1 = Date.now();
  for (const ch of sim.charges) {
    const r = await postCharge(ch);
    fired.push({ phone: ch.phone, merchant: ch.merchant, amount: ch.amount, id: r.transaction.id, tier: r.score.tier, timestamp: ch.timestamp });
  }
  const count = (t: string) => fired.filter((f) => f.tier === t).length;
  for (const t of ["work", "unsure", "personal"]) assert.ok(count(t) > 0, `simulated day produced no "${t}" charges`);
  ok(`${fired.length} charges scored in ${Date.now() - t1}ms: ${count("work")} work, ${count("unsure")} unsure, ${count("personal")} personal`);

  // 3. every unsure charge got a (mocked) text
  const unsure = fired.filter((f) => f.tier === "unsure");
  for (const u of unsure) {
    const asked = await c.messages.findOne({ to: u.phone, body: { $regex: `${u.merchant}.*Reply Y or N` } });
    assert.ok(asked, `no work-check text for ${u.merchant}`);
    assert.equal(asked.mocked, true);
  }
  ok(`${unsure.length} work-check text(s) sent (mock), e.g. "${(await c.messages.findOne({ to: unsure[0].phone, body: /Reply Y or N/ }))?.body}"`);

  // 4. employee replies Y by SMS: applies to their latest unsure charge
  const phone = unsure[0].phone;
  const target = unsure.filter((u) => u.phone === phone).sort((x, y) => y.timestamp.localeCompare(x.timestamp))[0];
  await postSms(phone, "Y");
  const fb = await c.feedback.findOne({ transactionId: target.id });
  assert.equal(fb?.answer, "work", "Y not recorded on the right charge");
  ok(`Y reply recorded for ${target.merchant} ${usd(target.amount)}`);

  // 4b. over the receipt threshold: we ask for a photo, the employee texts one (MMS)
  const waiting = await (await getDb()).collection("receipt_requests").findOne({ transactionId: target.id, status: "waiting" });
  if (waiting) {
    assert.ok(await c.messages.findOne({ to: phone, body: /receipt/i }), "no receipt request text");
    if (BASE) {
      ok(`receipt requested for ${target.merchant} (MMS step needs a real photo; stopping here over HTTP)`);
      return finish();
    }
    // stub the Twilio media download + Gemini vision with a clean receipt for this charge
    setDeps({
      fetchMedia: async () => ({ data: Buffer.from("fake-jpeg"), mimeType: "image/jpeg" }),
      parseReceipt: async () => ({
        ok: true,
        source: "mock",
        warnings: [],
        receipt: { merchant: target.merchant, total: target.amount, subtotal: target.amount, tax: 0, tip: 0, items: [{ name: "Ticket", quantity: 1, price: target.amount }] },
      }),
    });
    await postSms(phone, "", "https://api.twilio.com/2010-04-01/Accounts/AC0/Messages/MM0/Media/ME0");
    ok(`receipt requested by text, photo received and read`);
  }

  // 5. reimbursed through policy + payout ledger
  const tx = await c.transactions.findOne({ id: target.id });
  assert.ok(tx && ["paid", "needs_approval"].includes(tx.status), `tx status ${tx?.status}`);
  if (tx.status === "paid") {
    const dec = await c.decisions.findOne({ transactionId: target.id });
    const po = await c.payouts.findOne({ transactionId: target.id });
    assert.ok(dec?.paidAt && dec.amountPaid != null && dec.amountPaid > 0 && dec.amountPaid <= target.amount);
    assert.equal(po?.status, "paid");
    assert.ok(await c.messages.findOne({ to: phone, body: /^Paid back \$/ }), "no paid-back text");
    ok(`paid back ${usd(dec.amountPaid)} (ledger row ${po.id}), employee texted`);
  } else {
    ok(`${usd(target.amount)} held for a manager (over auto-pay limits)`);
  }

  // 6. dashboard shows it
  const dash = await getDashboardData();
  const row = dash.feed.find((r) => r.id === target.id);
  assert.ok(row, "charge missing from feed");
  assert.equal(Boolean(row.paidAt), tx.status === "paid");
  assert.ok(dash.stats.paidToday > 0, `paidToday ${dash.stats.paidToday}`);
  assert.equal(dash.stats.chargesToday, fired.length);
  assert.equal(dash.stats.questionsAsked, unsure.length);
  ok(`dashboard: paid back today ${usd(dash.stats.paidToday)}, ${dash.stats.autoHandledPct}% auto-handled, ${dash.stats.questionsAsked} question(s)`);

  // 7. employees text the other requested receipts; anything over $100 then waits on a manager
  if (!BASE) {
    const rr = (await getDb()).collection<{ transactionId: string; phone: string }>("receipt_requests");
    // an MMS settles the employee's most recent waiting request, so answer newest first
    const nextWaiting = () => rr.findOne({ status: "waiting" }, { sort: { createdAt: -1 } });
    let guard = 0;
    for (let w = await nextWaiting(); w; w = await nextWaiting()) {
      assert.ok(++guard <= fired.length, `receipt loop did not converge: ${JSON.stringify(w)}`);
      const t = fired.find((f) => f.id === w!.transactionId);
      assert.ok(t, "receipt request for unknown charge");
      setDeps({
        fetchMedia: async () => ({ data: Buffer.from("fake-jpeg"), mimeType: "image/jpeg" }),
        parseReceipt: async () => ({
          ok: true,
          source: "mock",
          warnings: [],
          receipt: { merchant: t.merchant, total: t.amount, subtotal: t.amount, tax: 0, tip: 0, items: [{ name: "Charge", quantity: 1, price: t.amount }] },
        }),
      });
      await postSms(w.phone, "", "https://api.twilio.com/2010-04-01/Accounts/AC0/Messages/MM1/Media/ME1");
    }
  }
  const heldTx = await c.transactions.findOne({ id: { $in: fired.map((f) => f.id) }, status: "needs_approval" });
  assert.ok(heldTx, "nothing went to approvals");
  assert.ok((await getDashboardData()).approvals.some((a) => a.id === heldTx.id), "held charge not on approvals tab");
  const approved = await approvePayout(heldTx.id);
  assert.ok(approved.ok && approved.status === "paid", JSON.stringify(approved));
  assert.equal((await c.transactions.findOne({ id: heldTx.id }))?.status, "paid");
  const again = await approvePayout(heldTx.id);
  assert.equal(again.ok, false, "double approve must not pay twice");
  ok(`${heldTx.merchant} held for approval, approved once (${usd(approved.amount)}), double-approve blocked`);

  // 8. personal charges never pay
  const personal = fired.filter((f) => f.tier === "personal").map((f) => f.id);
  assert.equal(await c.payouts.countDocuments({ transactionId: { $in: personal } }), 0);
  ok(`${personal.length} personal charges ignored, no payouts`);

  // 9. Oasis: personal charges are stored redacted + sealed; only the employee's key opens them
  const leaked = await c.transactions.countDocuments({ id: { $in: personal }, $or: [{ merchant: { $ne: PRIVATE_MERCHANT } }, { lat: { $ne: 0 } }] });
  assert.equal(leaked, 0, "a personal charge was stored in the clear");
  const sealedDec = await c.decisions.findOne({ transactionId: { $in: personal }, private: true });
  assert.ok(sealedDec?.sealed, "personal decision not sealed");
  assert.equal(sealedDec.signals.length, 0);
  const opened = await openForEmployee(sealedDec.employeeId, sealedDec.sealed);
  const original = fired.find((f) => f.id === sealedDec.transactionId);
  assert.equal(opened.amount, original?.amount);
  await assert.rejects(openForEmployee(sealedDec.employeeId === "emp_maya" ? "emp_priya" : "emp_maya", sealedDec.sealed));
  ok(`Oasis: ${personal.length} personal charges stored redacted; ${opened.merchant} opens only for its employee (${sealedDec.sealed.attestation.mode})`);

  finish();

  function finish() {
    console.log(`\nall ${step} steps passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

main()
  .catch((err) => {
    console.error("\n✗ e2e failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await (await getClient()).close();
  });
