import { NextResponse } from "next/server";
import { z } from "zod";
import { isSimSms, simThread } from "@/lib/notify/sim";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Phone = z.string().trim().regex(/^\+?[0-9]{6,16}$/);

// GET ?phone=+1...: that phone's simulated text thread, oldest first. The /phone page polls this.
export async function GET(req: Request) {
  if (!isSimSms()) return NextResponse.json({ error: "sim mode is off (set SMS_MODE=sim)" }, { status: 404 });
  // "+" in a query string decodes to a space, so put it back
  const raw = (new URL(req.url).searchParams.get("phone") ?? "").replace(/^ /, "+");
  const phone = Phone.safeParse(raw);
  if (!phone.success) return NextResponse.json({ error: "phone is required" }, { status: 400 });
  return NextResponse.json({ phone: phone.data, messages: await simThread(phone.data) });
}
