import { NextResponse } from "next/server";
import { resetEvents } from "../../_lib/events";
import { resetDemoData } from "@/lib/demo-reset";
import { isDemo } from "@/lib/payout/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await resetEvents();
  // DEMO_MODE: also wipe today's charges/payouts/texts and reseed, so the dashboard starts clean
  if (isDemo()) await resetDemoData();
  return NextResponse.json({ ok: true });
}
