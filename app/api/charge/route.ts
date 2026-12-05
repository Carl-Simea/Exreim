import { after, NextResponse } from "next/server";
import { z } from "zod";
import type { Employee, Transaction } from "@/lib/types";
import { scoreTransaction } from "@/lib/scoring";
import { explainTransaction } from "@/lib/scoring/explain";
import { sendWorkCheck } from "@/lib/notify/sms";
import { CHARGE_LIMIT, rateLimit } from "@/lib/notify/ratelimit";
import { deps } from "@/lib/payout/deps";
import { saveKnownItems, startReimbursement } from "@/lib/payout/reimburse";
import { isDemo } from "@/lib/payout/demo";
import { isSimSms } from "@/lib/notify/sim";
import { findOrCreateDemoEmployee } from "@/lib/demo-employee";
import { mark } from "@/lib/payout/timing";
import { buildScoringContext } from "@/lib/context";
import { recordChargeEvent } from "@/lib/sponsors/mongodb-live";
import { confidentialScore, PRIVATE_REASON, redactTransaction } from "@/lib/sponsors/oasis";

export const runtime = "nodejs";

// middle of the unsure band (tuned thresholds 0.44..0.49)
const DEMO_UNSURE_SCORE = 0.465;
const DEMO_WORK_SCORE = 0.86;

export const dynamic = "force-dynamic";

const EXPLAIN_BUDGET_MS = 1200;

const ChargeBody = z.object({
  phone: z.string().min(5),
  merchant: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  amount: z.coerce.number().positive().max(100_000),
  // optional: card networks send these, the demo form may not
  lat: z.coerce.number().optional(),
  lng: z.coerce.number().optional(),
  timestamp: z.string().optional(),
  // demo checkout: in DEMO_MODE the charge always lands in "unsure" so the Y/N text fires
  // true / "unsure": always ask. "work": the store is plainly work (office supplies, client dinner,
  // a bar tab claimed as work), so skip the question and let policy have the last word.
  demo: z.union([z.boolean(), z.enum(["unsure", "work"])]).optional(),
  // false: the cart goes to policy (line-item cuts) but not to scoring, e.g. a client dinner whose
  // bill has wine on it is still a work dinner because of the calendar, not the basket
  scoreCart: z.boolean().optional(),
  // itemized carts (e.g. /checkout) count as the receipt: no photo needed
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        quantity: z.coerce.number().positive().max(1000).default(1),
        price: z.coerce.number().min(-100_000).max(100_000),
      }),
    )
    .max(200)
    .optional(),
});

// POST {phone, merchant, category, amount} -> save -> score -> work: reimburse, unsure: text, personal: ignore
export async function POST(req: Request) {
  const receivedAt = new Date();
  const parsed = ChargeBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  }
  const body = parsed.data;

  if (!(await rateLimit(`charge:${body.phone}`, CHARGE_LIMIT.limit, CHARGE_LIMIT.windowMs)).ok) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }

  const c = await deps.collections();
  let employee: Employee | null = await c.employees.findOne({ phone: body.phone });
  // demo checkout / DEMO_MODE: any phone works. An unknown number becomes a demo employee at the demo
  // employee's office, so texts go to (and Y replies come from) that phone.
  if (!employee && (isDemo() || body.demo)) employee = await findOrCreateDemoEmployee(c, body.phone);
  if (!employee) return NextResponse.json({ error: `no employee with phone ${body.phone}` }, { status: 404 });

  const tx: Transaction = {
    id: `tx_${crypto.randomUUID()}`,
    employeeId: employee.id,
    merchant: body.merchant,
    category: body.category,
    amount: Math.round(body.amount * 100) / 100,
    timestamp: body.timestamp ?? deps.now().toISOString(),
    // no location given: assume the employee's office city
    lat: body.lat ?? employee.office.lat,
    lng: body.lng ?? employee.office.lng,
    status: "new",
  };
  // the row is written after scoring: a personal charge must never hit the company db (or its
  // oplog / change stream) with merchant + location in the clear
  await Promise.all([
    body.items?.length ? saveKnownItems(tx.id, body.items) : null,
    mark(tx.id, "charge_received", receivedAt),
  ]);

  const ctx = await buildScoringContext(c, employee);
  // an itemized cart (e.g. /checkout) is the receipt: let scoring read what's in the basket
  if (body.items?.length) {
    ctx.receipts = [
      ...(ctx.receipts ?? []),
      // scoreCart:false -> scoring knows a matching receipt exists, but not what's on it
      { merchant: tx.merchant, amount: tx.amount, timestamp: tx.timestamp, ...(body.scoreCart === false ? {} : { items: body.items }) },
    ];
  }
  const score = scoreTransaction(tx, ctx);
  // demo checkout in DEMO_MODE, or the /phone demo buttons in SMS_MODE=sim: force the tier so the live
  // demo shows the text -> Y -> paid loop every time. Real charges (no `demo` flag) are never forced.
  const want = body.demo === "work" ? "work" : body.demo ? "unsure" : null;
  if ((isDemo() || isSimSms()) && want && score.tier !== want) {
    score.tier = want;
    score.score = want === "work" ? DEMO_WORK_SCORE : DEMO_UNSURE_SCORE;
    score.reason =
      want === "work"
        ? `$${tx.amount.toFixed(2)} at ${tx.merchant}: bought for work, near the office, during work hours.`
        : isDemo()
          ? `$${tx.amount.toFixed(2)} at ${tx.merchant}: office supplies, but not every item is clearly for work. Was this a work expense?`
          : `$${tx.amount.toFixed(2)} at ${tx.merchant}: ${score.signals.join("; ") || "not clearly work or personal"}. Was this a work expense?`;
  }
  // gemini rewrites the reason for "unsure" charges. Capped so a slow model can't eat the
  // "paid back in under 5s" budget; skipped in demo mode. The template reason is the fallback.
  if (!isDemo() && score.tier === "unsure") {
    const explained = await Promise.race([
      explainTransaction(tx, score).catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), EXPLAIN_BUDGET_MS)),
    ]);
    if (explained?.reason) score.reason = explained.reason;
  }
  // Oasis: personal charges are (re)scored in the ROFL enclave and come back sealed
  const conf = await confidentialScore(tx, ctx, score);
  const isPrivate = conf.tier === "personal";
  const stored: Transaction = { ...(isPrivate ? redactTransaction(tx) : tx), status: score.tier };
  await c.transactions.insertOne({ ...stored });
  await c.decisions.insertOne({
    transactionId: tx.id,
    employeeId: tx.employeeId,
    tier: conf.tier,
    ...(conf.tier === "personal"
      ? { reason: PRIVATE_REASON, signals: [], private: true, sealed: conf.sealed }
      : { score: score.score, reason: score.reason, signals: score.signals }),
    createdAt: deps.now().toISOString(),
  });
  await mark(tx.id, "scored");
  tx.status = score.tier;
  // time-series point for the activity chart; runs after the response so it never slows a charge
  const record = () => recordChargeEvent({ kind: "scored", employeeId: tx.employeeId, tier: score.tier, category: stored.category }, tx.amount, tx.timestamp);
  try {
    after(record);
  } catch {
    void record(); // called outside a Next request (tests, e2e): fire and forget
  }

  let action: Record<string, unknown>;
  if (score.tier === "work") {
    const out = await startReimbursement(tx, employee);
    action = { action: "reimburse", ...out, ...("payout" in out ? { payout: { ...out.payout, row: undefined } } : {}) };
  } else if (score.tier === "unsure") {
    const sms = await sendWorkCheck(employee.phone, tx);
    await mark(tx.id, "work_check_sent");
    action = { action: "texted", sms };
  } else {
    action = { action: "ignored" };
  }

  return NextResponse.json({
    orderId: tx.id,
    transaction: isPrivate ? stored : tx,
    score: isPrivate
      ? { tier: "personal", score: score.score, reason: PRIVATE_REASON, private: true }
      : { tier: score.tier, score: score.score, reason: score.reason, signals: score.signals, bars: score.bars },
    ...action,
  });
}
