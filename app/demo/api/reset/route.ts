import { NextResponse } from "next/server";
import { resetEvents } from "../../_lib/events";
import { resetDemoData } from "@/lib/demo-reset";
import { isDemo } from "@/lib/payout/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  // DEMO_MODE: wipe today's charges/payouts/texts and reseed first, so the dashboard is whole again
  // by the time the stage shows "waiting"
  if (isDemo()) await resetDemoData();
  await resetEvents();
  return NextResponse.json({ ok: true });
}
