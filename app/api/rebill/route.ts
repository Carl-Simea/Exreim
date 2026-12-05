import { NextResponse } from "next/server";
import { z } from "zod";
import { moneyFlow, tagAndRebill } from "@/lib/payout/rebill";
import { slug } from "@/lib/payout/billable";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

// GET /api/rebill?days=30 -> money out (reimbursed) vs money back in (rebilled to clients via Monk)
export async function GET(req: Request) {
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return NextResponse.json({ error: "invalid query", issues: q.error.issues }, { status: 400 });
  try {
    return NextResponse.json(await moneyFlow({ sinceDays: q.data.days, limit: q.data.limit }), {
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    console.error("[rebill] summary failed", e);
    return NextResponse.json({ error: "summary unavailable" }, { status: 503 });
  }
}

const Body = z.object({
  transactionId: z.string().min(1).max(100),
  clientName: z.string().trim().min(2).max(100),
  clientId: z.string().trim().min(1).max(100).optional(),
  projectName: z.string().trim().min(1).max(100).optional(),
  projectId: z.string().trim().min(1).max(100).optional(),
  by: z.string().trim().max(100).optional(),
});

// POST /api/rebill {transactionId, clientName, projectName?} -> tag a charge as billable; rebills now if already paid
export async function POST(req: Request) {
  if (process.env.APPROVE_API_TOKEN && req.headers.get("authorization") !== `Bearer ${process.env.APPROVE_API_TOKEN}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  const b = parsed.data;
  const out = await tagAndRebill(
    b.transactionId,
    {
      clientId: b.clientId ?? `client_${slug(b.clientName)}`,
      clientName: b.clientName,
      ...(b.projectName ? { projectName: b.projectName, projectId: b.projectId ?? `project_${slug(b.projectName)}` } : {}),
    },
    `dashboard:${b.by ?? "manager"}`,
  );
  if (!out.rebilled && out.why === "not_found") return NextResponse.json({ error: "transaction not found" }, { status: 404 });
  return NextResponse.json(out, { status: out.rebilled ? 201 : 200 });
}
