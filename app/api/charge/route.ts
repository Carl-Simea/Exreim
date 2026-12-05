import { NextResponse } from "next/server";
import { z } from "zod";
import type { Transaction } from "@/lib/types";
import { scoreTransaction } from "@/lib/scoring";
import { explainTransaction } from "@/lib/scoring/explain";
import { sendWorkCheck } from "@/lib/notify/sms";
import { CHARGE_LIMIT, rateLimit } from "@/lib/notify/ratelimit";
import { deps } from "@/lib/payout/deps";
import { startReimbursement } from "@/lib/payout/reimburse";
import { buildScoringContext } from "@/lib/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ChargeBody = z.object({
  phone: z.string().min(5),
  merchant: z.string().min(1).max(200),
  category: z.string().min(1).max(100),
  amount: z.coerce.number().positive().max(100_000),
  // optional: card networks send these, the demo form may not
  lat: z.coerce.number().optional(),
  lng: z.coerce.number().optional(),
  timestamp: z.string().optional(),
});

// POST {phone, merchant, category, amount} -> save -> score -> work: reimburse, unsure: text, personal: ignore
export async function POST(req: Request) {
  const parsed = ChargeBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  }
  const body = parsed.data;

  if (!(await rateLimit(`charge:${body.phone}`, CHARGE_LIMIT.limit, CHARGE_LIMIT.windowMs)).ok) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }

  const c = await deps.collections();
  const employee = await c.employees.findOne({ phone: body.phone });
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
  await c.transactions.insertOne({ ...tx });

  const ctx = await buildScoringContext(c, employee);
  const score = scoreTransaction(tx, ctx);
  // gemini rewrites the reason for "unsure" charges (falls back to the template)
  score.reason = (await explainTransaction(tx, score)).reason;
  await c.decisions.insertOne({
    transactionId: tx.id,
    employeeId: tx.employeeId,
    tier: score.tier,
    score: score.score,
    reason: score.reason,
    signals: score.signals,
    createdAt: deps.now().toISOString(),
  });
  await c.transactions.updateOne({ id: tx.id }, { $set: { status: score.tier } });
  tx.status = score.tier;

  let action: Record<string, unknown>;
  if (score.tier === "work") {
    const out = await startReimbursement(tx, employee);
    action = { action: "reimburse", ...out, ...("payout" in out ? { payout: { ...out.payout, row: undefined } } : {}) };
  } else if (score.tier === "unsure") {
    action = { action: "texted", sms: await sendWorkCheck(employee.phone, tx) };
  } else {
    action = { action: "ignored" };
  }

  return NextResponse.json({
    transaction: tx,
    score: { tier: score.tier, score: score.score, reason: score.reason },
    ...action,
  });
}
