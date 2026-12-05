/**
 * Full-stack e2e against a running server + real Mongo:
 *   A. real browser clicks Pay on /checkout -> /api/charge -> score -> text -> Y reply (Twilio webhook)
 *      -> policy -> payout -> ledger -> Monk sync
 *   B. card-feed charges through the same pipeline (Uber on a trip, a client dinner -> Monk rebill)
 * and measures buy -> "Paid back" against the 5s budget via /api/latency.
 *
 *   BASE_URL=http://localhost:3000 MONGODB_URI=... npx tsx lib/payout/__e2e__/checkout-flow.ts
 *
 * Seed first (npm run seed). Run the server with DEMO_MODE=true and MANAGER_PHONE set.
 * Fixture: puts a work trip + client dinner on the buyer's calendar for "now" (E2E_NO_TRIP=1 skips it).
 * Uses the Playwright installed on the machine (not a package.json dep).
 */
import { createRequire } from "node:module";
import { MongoClient, type Db } from "mongodb";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const PHONE = process.env.E2E_PHONE ?? "+15555550101";
const MANAGER = process.env.MANAGER_PHONE ?? "+15555550199";
const BUDGET_MS = 5000;

type Msg = { to: string; body: string; createdAt: string };
type Tx = { id: string; amount: number; employeeId: string };
type Step = { name: string; ok: boolean; ms?: number; note?: string };
const steps: Step[] = [];
const step = (name: string, ok: boolean, note?: string, ms?: number) => {
  steps.push({ name, ok, note, ms });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ms != null ? `  (${ms}ms)` : ""}${note ? `  ${note}` : ""}`);
};

async function waitFor<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 10_000, everyMs = 50): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return null;
}

const textAfter = (db: Db, to: string, since: Date, re: RegExp) =>
  waitFor(async () => {
    const msgs = await db.collection<Msg>("messages").find({ to, createdAt: { $gte: since.toISOString() } }).sort({ createdAt: 1 }).toArray();
    return msgs.find((m) => re.test(m.body)) ?? null;
  });

async function twilioReply(from: string, body: string, extra: Record<string, string> = {}) {
  return fetch(`${BASE}/api/sms`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: from, Body: body, ...extra }).toString(),
  });
}

// minimal typing for the bits of Playwright we use (it isn't a project dependency)
type Locator = { click(): Promise<void>; fill(v: string): Promise<void>; first(): Locator };
type Page = {
  goto(u: string, o?: { waitUntil?: string }): Promise<unknown>;
  locator(s: string): Locator;
  getByRole(role: string, o: { name: RegExp }): Locator;
  on(e: "pageerror", cb: (e: Error) => void): void;
  screenshot(o: { path: string; fullPage: boolean }): Promise<unknown>;
};
type Browser = { newPage(o?: { viewport?: { width: number; height: number } }): Promise<Page>; close(): Promise<void> };

// score -> text -> Y -> policy -> payout -> ledger -> monk -> timing, for any charge
async function followCharge(db: Db, label: string, tx: Tx, startedAt: Date, phone: string, expectRebill: boolean) {
  const decision = await waitFor(() => db.collection("decisions").findOne({ transactionId: tx.id }));
  step(`${label}: scored, reason logged`, !!decision?.reason, decision ? `${decision.tier} ${decision.score} "${decision.reason}"` : "");
  if (!decision || decision.tier === "personal") {
    step(`${label}: reached a payout`, false, "scored personal, so nothing gets texted (see breaks in docs/agent-c.md)");
    return;
  }
  if (decision.tier === "unsure") {
    const ask = await textAfter(db, phone, startedAt, /Work expense\? Reply Y or N/);
    step(`${label}: "Work expense?" text`, !!ask, ask?.body, ask ? Date.parse(ask.createdAt) - startedAt.getTime() : undefined);
    const r = await twilioReply(phone, "Y");
    step(`${label}: Y reply accepted by /api/sms`, r.ok, `${r.status}`);
  }
  let outcome = await textAfter(db, phone, startedAt, /^(Paid back|.*needs your manager|.*isn't covered|.*Snap a photo)/);
  step(`${label}: outcome text`, !!outcome, outcome?.body);
  if (outcome && /Snap a photo/.test(outcome.body)) {
    // MMS: in DEMO_MODE the photo isn't downloaded, a receipt matching the charge stands in
    const r = await twilioReply(phone, "", {
      NumMedia: "1",
      MediaUrl0: "https://api.twilio.com/2010-04-01/Accounts/ACe2e/Messages/MMe2e/Media/MEe2e",
      MediaContentType0: "image/jpeg",
    });
    step(`${label}: receipt photo accepted by /api/sms`, r.ok, `${r.status}`);
    outcome = await textAfter(db, phone, startedAt, /^(Paid back|.*needs your manager|.*isn't covered)/);
    step(`${label}: outcome after receipt`, !!outcome, outcome?.body);
  }
  if (outcome && /needs your manager/.test(outcome.body)) {
    const ask = await textAfter(db, MANAGER, startedAt, /requests .* approve\? Y\/N/);
    step(`${label}: manager asked`, !!ask, ask?.body);
    const r = await twilioReply(MANAGER, "Y");
    step(`${label}: manager Y accepted`, r.ok, `${r.status}`);
  }
  const paid = await textAfter(db, phone, startedAt, /^Paid back/);
  step(`${label}: "Paid back" text`, !!paid, paid?.body);

  const row = await waitFor(() => db.collection("payouts").findOne({ transactionId: tx.id, status: "paid" }));
  step(`${label}: ledger row paid`, !!row?.stripeId && (row?.history?.length ?? 0) >= 2, row ? `${row.id} ${row.stripeId}, ${row.history.length} history events` : "");
  step(`${label}: policy snapshot on ledger`, !!row?.policy, row?.policy?.message);
  const monk = await waitFor(() => db.collection("payouts").findOne({ transactionId: tx.id, "monk.status": { $exists: true } }));
  step(`${label}: synced to Monk (AP)`, !!monk && monk.monk.status !== "failed", monk?.monk?.status);
  const rebill = await waitFor(() => db.collection("rebills").findOne({ transactionId: tx.id }), expectRebill ? 5000 : 300);
  step(
    `${label}: Monk client rebill`,
    expectRebill ? !!rebill : true,
    rebill ? `${rebill.invoiceNumber ?? ""} -> ${rebill.client?.name ?? "?"} $${rebill.amount}` : "not billable (expected)",
  );

  await waitFor(() => db.collection("timings").findOne({ transactionId: tx.id, "marks.paid_text_sent": { $exists: true } }));
  const lat = (await (await fetch(`${BASE}/api/latency?limit=50`)).json()) as {
    recent: { transactionId: string; path: string; systemMs: number; humanMs: number; stages: { stage: string; atMs: number }[] }[];
  };
  const mine = lat.recent.find((r) => r.transactionId === tx.id);
  const wall = paid ? Date.parse(paid.createdAt) - startedAt.getTime() : null;
  step(`${label}: every stage timed`, !!mine, mine?.stages.map((s) => `${s.stage}+${s.atMs}`).join(" "));
  step(
    `${label}: buy -> "Paid back" under ${BUDGET_MS / 1000}s`,
    !!mine && mine.systemMs < BUDGET_MS,
    mine ? `system ${mine.systemMs}ms (${mine.path}), people ${mine.humanMs}ms, wall ${wall}ms` : "",
    mine?.systemMs,
  );
}

async function apiCharge(db: Db, label: string, body: Record<string, unknown>, expectRebill: boolean) {
  const startedAt = new Date();
  const res = await fetch(`${BASE}/api/charge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json()) as { orderId?: string; transaction?: Tx };
  step(`${label}: /api/charge`, res.ok && !!json.transaction, `${res.status} ${json.orderId ?? ""}`, Date.now() - startedAt.getTime());
  if (json.transaction) await followCharge(db, label, json.transaction, startedAt, String(body.phone), expectRebill);
}

async function main() {
  const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
  const db = mongo.db();
  const req = createRequire(process.env.PLAYWRIGHT_PATH ?? `${process.cwd()}/`);
  const resolved = (() => {
    try {
      return req.resolve("playwright");
    } catch {
      return "/opt/node-tools/node_modules/playwright/index.js";
    }
  })();
  const { chromium } = req(resolved) as { chromium: { launch(): Promise<Browser> } };
  const browser = await chromium.launch();

  const emp = await db.collection("employees").findOne({ phone: PHONE });
  if (!emp) throw new Error(`seed the db first: no employee ${PHONE}`);
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  // demo story: the buyer is on a work trip today with a client dinner tonight.
  // /checkout sends no location, so its charge lands at the office; the trip is put there.
  await db.collection("calendar").deleteMany({ id: { $in: ["e2e_trip", "e2e_dinner"] } });
  if (!process.env.E2E_NO_TRIP) {
    await db.collection("calendar").insertMany([
      { id: "e2e_trip", employeeId: emp.id, title: "Client offsite (e2e)", kind: "travel", start: iso(now - 6 * 3600_000), end: iso(now + 6 * 3600_000), location: { lat: emp.office.lat, lng: emp.office.lng, label: "office" } },
      { id: "e2e_dinner", employeeId: emp.id, title: "Dinner w/ Northwind exec team", kind: "client_dinner", start: iso(now - 30 * 60_000), end: iso(now + 90 * 60_000), location: { lat: 40.7506, lng: -73.9866, label: "Keens" } },
    ]);
  }

  // ---------- A. real browser buy on /checkout (phone viewport) ----------
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(`${BASE}/checkout`, { waitUntil: "networkidle" });
  await page.locator("#phone").fill(PHONE.replace(/^\+1/, ""));
  const clickedAt = new Date();
  await page.getByRole("button", { name: /pay|place order|buy/i }).first().click();
  const tx = await waitFor(() =>
    db.collection<Tx>("transactions").findOne({ employeeId: emp.id, merchant: "CVS Pharmacy", timestamp: { $gte: iso(clickedAt.getTime() - 2000) } }, { sort: { timestamp: -1 } }),
  );
  step("checkout: buy click saved the charge", !!tx, tx ? `${tx.id} $${tx.amount}` : "no transaction", tx ? Date.now() - clickedAt.getTime() : undefined);
  step("checkout: no JS errors", pageErrors.length === 0, pageErrors.join("; "));
  const lines = tx ? await db.collection("line_items").findOne({ transactionId: tx.id }) : null;
  step("checkout: cart stored as the receipt", !!lines?.items?.length, `${lines?.items?.length ?? 0} items`);
  if (tx) await followCharge(db, "checkout", tx, clickedAt, PHONE, false);

  // ---------- B. card-feed charges through the same pipeline ----------
  await apiCharge(db, "uber on the trip", { phone: PHONE, merchant: "Uber", category: "rideshare", amount: 23.4, lat: emp.office.lat, lng: emp.office.lng }, false);
  await apiCharge(db, "client dinner", { phone: PHONE, merchant: "Keens Steakhouse", category: "restaurant", amount: 64.2, lat: 40.7506, lng: -73.9866 }, true);

  // ---------- C. what a judge opens ----------
  const flow = (await (await fetch(`${BASE}/api/rebill`)).json()) as { out: number; backIn: number };
  step("/api/rebill money out vs back in", flow.out > 0, `out $${flow.out}, back in $${flow.backIn}`);
  for (const path of ["/", "/rebills", "/checkout"]) {
    const t = Date.now();
    const res = await fetch(`${BASE}${path}`);
    step(`${path} loads`, res.ok, `${res.status}`, Date.now() - t);
  }
  if (process.env.E2E_SCREENSHOT) {
    const p2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await p2.goto(`${BASE}/rebills`, { waitUntil: "networkidle" });
    await new Promise((r) => setTimeout(r, 1500));
    await p2.screenshot({ path: process.env.E2E_SCREENSHOT, fullPage: true });
  }
  return finish(browser, mongo);
}

async function finish(browser: Browser, mongo: MongoClient) {
  await browser.close();
  await mongo.close();
  const failed = steps.filter((s) => !s.ok);
  console.log(`\n${steps.length - failed.length}/${steps.length} steps passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
