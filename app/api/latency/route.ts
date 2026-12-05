import { NextResponse } from "next/server";
import { z } from "zod";
import { latencyReport } from "@/lib/payout/timing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ limit: z.coerce.number().int().min(1).max(200).default(30) });

// GET /api/latency -> buy -> "Paid back" timings (system time vs the 5s budget, human wait split out)
export async function GET(req: Request) {
  const q = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return NextResponse.json({ error: "invalid query", issues: q.error.issues }, { status: 400 });
  try {
    return NextResponse.json(await latencyReport(q.data.limit), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[latency] report failed", e);
    return NextResponse.json({ error: "latency unavailable" }, { status: 503 });
  }
}
