import { NextResponse } from "next/server";
import { resetEvents } from "../../_lib/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await resetEvents();
  return NextResponse.json({ ok: true });
}
