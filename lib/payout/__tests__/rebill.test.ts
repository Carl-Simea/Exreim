// run: npx tsx --test lib/payout/__tests__/*.test.ts
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { POST as sms } from "@/app/api/sms/route";
import { GET as getRebills, POST as tagRebill } from "@/app/api/rebill/route";
import { clientFromTitle, tagFromCalendar } from "../billable";
import { moneyFlow, type Rebill } from "../rebill";
import { MonkInvoice, rebillNumber, setMonkFetch } from "@/lib/sponsors/monk";
import { setup, MAYA, NOW, twilioRequest, jsonRequest, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => {
  h = setup();
  await h.seed();
});

const yes = () => sms(twilioRequest({ From: MAYA.phone, Body: "Y" }));
const photo = () => sms(twilioRequest({ From: MAYA.phone, Body: "", NumMedia: "1", MediaUrl0: "https://api.twilio.com/m/1" }));
const rebillRows = () => h.db.collection("rebills").rows as unknown as Rebill[];
const invoices = () => h.db.collection("monk_invoices").rows as unknown as MonkInvoice[];

async function clientDinner(title = "Dinner w/ Northwind exec team") {
  await h.db.collection("calendar").insertOne({
    id: "ev_dinner", employeeId: MAYA.id, title, kind: "client_dinner",
    start: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
    end: new Date(NOW.getTime() + 60 * 60 * 1000).toISOString(),
    location: { lat: 41.88, lng: -87.63, label: "RPM Steak" },
  });
}

test("client names come out of calendar titles", () => {
  assert.equal(clientFromTitle("Dinner w/ Northwind exec team"), "Northwind");
  assert.equal(clientFromTitle("Lunch with Acme Corp"), "Acme Corp");
  assert.equal(clientFromTitle("Dinner w/ Umbrella Health - Q4 renewal"), "Umbrella Health");
  assert.equal(clientFromTitle("1:1 with me"), "me");
  assert.equal(clientFromTitle("Team offsite"), null);
  assert.equal(tagFromCalendar({ timestamp: NOW.toISOString() }, []), null);
});

test("paid client dinner -> Monk rebill invoice for exactly what was paid (alcohol never passed on)", async () => {
  await clientDinner();
  const tx = await h.addTx({ merchant: "Joe's Diner", category: "restaurant", amount: 54 });
  await yes();
  h.setReceipt({ total: 54, items: [{ name: "Steak", quantity: 1, price: 42 }, { name: "Beer", quantity: 2, price: 12 }] });
  await photo();

  const [rb] = rebillRows();
  assert.equal(rb.client.name, "Northwind");
  assert.equal(rb.amount, 42);
  assert.equal(rb.tag.source, "calendar");
  assert.equal(rb.monk.status, "mocked");
  assert.equal(rb.transactionId, tx.id);

  const [inv] = invoices();
  assert.equal(inv.direction, "receivable");
  assert.equal(inv.customer.name, "Northwind");
  assert.equal(inv.amount, 42);
  assert.equal(inv.lines[0].receiptAttached, true);
  assert.equal(inv.terms, "net_30");
  assert.equal(inv.issueDate, "2026-12-02");
  assert.equal(inv.dueDate, "2027-01-01");
  assert.match(inv.number, /^RB-20261202-[A-Z0-9]{6}$/);

  const row = h.payouts()[0];
  assert.equal(row.rebill?.clientName, "Northwind");
  assert.match(row.history.at(-1)!.note, /rebilled Northwind on invoice RB-/);
});

test("Cognee tag on the decision wins over the calendar, with project", async () => {
  await clientDinner();
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await h.db.collection("decisions").updateOne({ transactionId: tx.id }, {
    $set: { billable: { clientId: "acme", clientName: "Acme", projectId: "p1", projectName: "Acme rollout", source: "cognee", confidence: 0.92, evidence: "Maya ↔ Acme rollout ↔ Uber" } },
  });
  await yes();
  const [rb] = rebillRows();
  assert.equal(rb.client.name, "Acme");
  assert.equal(rb.project?.name, "Acme rollout");
  assert.equal(invoices()[0].project?.name, "Acme rollout");
});

test("no client, or a shaky tag, means no invoice", async () => {
  await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await yes();
  assert.equal(rebillRows().length, 0);

  const tx2 = await h.addTx({ merchant: "Lyft", category: "rideshare", amount: 19 });
  await h.db.collection("decisions").updateOne({ transactionId: tx2.id }, {
    $set: { billable: { clientId: "x", clientName: "Maybe Corp", source: "cognee", confidence: 0.3, evidence: "weak" } },
  });
  await yes();
  assert.equal(rebillRows().length, 0);
  assert.equal(invoices().length, 0);
});

test("garbage tags from upstream are ignored (zod), falls back to calendar", async () => {
  await clientDinner("Lunch with Globex");
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await h.db.collection("decisions").updateOne({ transactionId: tx.id }, { $set: { billable: { clientName: "" } } });
  await yes();
  assert.equal(rebillRows()[0].client.name, "Globex");
});

test("manager-approved payouts rebill too", async () => {
  await clientDinner();
  await h.addTx({ merchant: "Marriott", category: "Hotel", amount: 212 });
  await yes();
  h.setReceipt({ total: 212, items: [{ name: "Room", quantity: 1, price: 212 }] });
  await photo();
  assert.equal(rebillRows().length, 0); // not paid yet
  await sms(twilioRequest({ From: "+15555550199", Body: "Y" }));
  assert.equal(rebillRows()[0].amount, 212);
});

test("tagging after payment via POST /api/rebill invoices once", async () => {
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await yes();
  const body = { transactionId: tx.id, clientName: "Initech", projectName: "TPS migration" };
  const first = await tagRebill(jsonRequest("/api/rebill", body));
  assert.equal(first.status, 201);
  const again = await tagRebill(jsonRequest("/api/rebill", body));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).why, "already_rebilled");
  assert.equal(invoices().length, 1);
  assert.equal(rebillRows()[0].tag.source, "manual");
  assert.equal(rebillRows()[0].project?.name, "TPS migration");
});

test("tagging before payment stores the tag; the rebill fires when it's paid", async () => {
  const tx = await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  const res = await tagRebill(jsonRequest("/api/rebill", { transactionId: tx.id, clientName: "Initech" }));
  assert.equal((await res.json()).why, "not_paid");
  await yes();
  assert.equal(rebillRows()[0].client.name, "Initech");
});

test("POST /api/rebill validates input", async () => {
  assert.equal((await tagRebill(jsonRequest("/api/rebill", { transactionId: "x" }))).status, 400);
  assert.equal((await tagRebill(jsonRequest("/api/rebill", { transactionId: "nope", clientName: "Acme" }))).status, 404);
});

test("GET /api/rebill: money out vs money back in", async () => {
  await clientDinner();
  await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await yes();
  h.advance(3 * 60 * 60 * 1000); // after the dinner window
  await h.addTx({ merchant: "Lyft", category: "rideshare", amount: 17 });
  await yes();

  const flow = await (await getRebills(jsonRequest("/api/rebill", null, "GET"))).json();
  assert.equal(flow.out, 40);
  assert.equal(flow.backIn, 23);
  assert.equal(flow.net, 17);
  assert.equal(flow.recoveryRate, 23 / 40);
  assert.deepEqual(flow.byClient, [{ clientId: "client_northwind", clientName: "Northwind", invoiced: 23, count: 1 }]);
  assert.equal(flow.recent[0].merchant, "Lyft");
  assert.equal(flow.recent[0].rebill, null);
  assert.equal(flow.recent[1].rebill.client, "Northwind");
  assert.equal(flow.monkMode, "mock");
  assert.equal((await getRebills(jsonRequest("/api/rebill?days=0", null, "GET"))).status, 400);
});

test("live Monk AR: posts the invoice with idempotency key, retries 5xx, failures don't count as money back", async () => {
  process.env.MONK_AR_INVOICE_URL = "https://monk.example/ar/invoices";
  process.env.MONK_API_KEY = "k";
  const sent: { key: string | null; body: MonkInvoice }[] = [];
  let fail = 1;
  setMonkFetch(async (url, init) => {
    if (String(url) !== process.env.MONK_AR_INVOICE_URL) return Response.json({ id: "rec_1" });
    sent.push({ key: new Headers(init?.headers).get("idempotency-key"), body: JSON.parse(String(init?.body)) as MonkInvoice });
    if (fail-- > 0) return new Response("busy", { status: 502 });
    return Response.json({ id: "inv_live_1" });
  });
  await clientDinner();
  await h.addTx({ merchant: "Uber", category: "rideshare", amount: 23 });
  await yes();

  assert.equal(sent.length, 2);
  assert.ok(sent.every((s) => s.key === sent[0].key && s.key?.startsWith("rebill:po_")));
  assert.equal(rebillRows()[0].monk.status, "created");
  assert.equal(rebillRows()[0].monk.invoiceId, "inv_live_1");
  assert.equal(invoices().length, 0); // live mode doesn't write the mock collection

  // a permanently failing invoice is recorded but not counted as recovered
  setMonkFetch(async (url) => String(url) === process.env.MONK_AR_INVOICE_URL ? new Response("bad", { status: 422 }) : Response.json({}));
  h.advance(60_000);
  await h.addTx({ merchant: "Lyft", category: "rideshare", amount: 10 });
  await yes();
  const failed = rebillRows().find((r) => r.amount === 10);
  assert.equal(failed?.monk.status, "failed");
  const flow = await moneyFlow();
  assert.equal(flow.backIn, 23);
});

test("invoice schema refuses lines that don't add up", () => {
  const ok = {
    externalId: "rebill:po_1", type: "client_rebill", direction: "receivable", number: rebillNumber("po_abc123", NOW),
    customer: { id: "c", name: "C" }, currency: "USD", amount: 10, issueDate: "2026-12-02", dueDate: "2027-01-01", terms: "net_30",
    lines: [{ description: "x", quantity: 1, unitAmount: 10, amount: 10, expenseDate: NOW.toISOString(), incurredBy: "M", receiptAttached: false }],
    memo: "m", source: { payoutId: "po_1", tagSource: "manual", tagEvidence: "e" },
  };
  assert.equal(MonkInvoice.safeParse(ok).success, true);
  assert.equal(MonkInvoice.safeParse({ ...ok, amount: 11 }).success, false);
  assert.equal(rebillNumber("po_abc123", NOW), "RB-20261202-ABC123");
});
