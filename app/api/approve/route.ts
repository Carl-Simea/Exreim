import { NextResponse } from "next/server";
import { z } from "zod";
import { deps } from "@/lib/payout/deps";
import { decide, listPending } from "@/lib/payout/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Optional shared secret. If APPROVE_API_TOKEN is set, callers must send
// `Authorization: Bearer <token>`. Leave unset for the local demo dashboard.
function authorized(req: Request): boolean {
  const token = process.env.APPROVE_API_TOKEN;
  if (!token) return true;
  return req.headers.get("authorization") === `Bearer ${token}`;
}

// GET /api/approve -> payouts waiting on a manager (and failed ones that can be retried)
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const rows = await listPending();
  const c = await deps.collections();
  const empIds = [...new Set(rows.map((r) => r.employeeId))];
  const txIds = rows.map((r) => r.transactionId).filter((x): x is string => !!x);
  const [emps, txs] = await Promise.all([
    c.employees.find({ id: { $in: empIds } }).toArray(),
    c.transactions.find({ id: { $in: txIds } }).toArray(),
  ]);
  const empById = new Map(emps.map((e) => [e.id, e]));
  const txById = new Map(txs.map((t) => [t.id, t]));
  return NextResponse.json({
    pending: rows.map((r) => {
      const tx = r.transactionId ? txById.get(r.transactionId) : undefined;
      return {
        payoutId: r.id,
        status: r.status,
        amount: r.amount,
        reason: r.reason,
        error: r.error,
        policy: r.policy,
        history: r.history ?? [],
        createdAt: r.createdAt,
        employee: { id: r.employeeId, name: empById.get(r.employeeId)?.name ?? r.employeeId },
        transaction: tx ? { id: tx.id, merchant: tx.merchant, category: tx.category, amount: tx.amount } : null,
      };
    }),
  });
}

const Body = z.object({
  payoutId: z.string().min(1),
  decision: z.enum(["approve", "reject"]),
  by: z.string().max(100).optional(),
});

// POST /api/approve {payoutId, decision: "approve"|"reject", by?}
export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  const { payoutId, decision, by } = parsed.data;

  const r = await decide(payoutId, decision === "approve", `dashboard:${by ?? "manager"}`);
  if (!r.ok) return NextResponse.json({ error: r.error, payout: r.row ?? null }, { status: r.status });
  if (r.decision === "rejected") return NextResponse.json({ decision: "rejected", payout: r.row });
  const { row, ...rest } = r.payout;
  return NextResponse.json({ decision: "approved", result: rest, payout: row });
}
