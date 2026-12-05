import { NextResponse } from "next/server";
import { latestEvents } from "../../_lib/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ now: Date.now(), events: await latestEvents(6) }, { headers: { "Cache-Control": "no-store" } });
}
