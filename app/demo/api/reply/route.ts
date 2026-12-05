import { NextResponse } from "next/server";
import { z } from "zod";
import { handleReply } from "@/lib/notify/reply";
import { getEvent } from "../../_lib/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Body = z.object({ id: z.string().min(1).max(80), text: z.enum(["Y", "N"]) });

/**
 * The on-screen Y / N buttons. Keyed by the charge, not the typed phone number, so they always answer
 * the right charge. Same handler as an SMS or WhatsApp reply; whichever answer lands first wins.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  const ev = await getEvent(parsed.data.id);
  if (!ev?.phone || !ev.txId) return NextResponse.json({ error: "charge not found" }, { status: 404 });
  const r = await handleReply(ev.phone, parsed.data.text, { channel: "web", transactionId: ev.txId });
  const fresh = await getEvent(parsed.data.id);
  const { phone: _phone, ...event } = fresh ?? ev;
  return NextResponse.json({ handled: r.handled, event });
}
