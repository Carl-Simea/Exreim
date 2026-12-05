import { NextResponse } from "next/server";
import { z } from "zod";
import { handleInboundMessage } from "@/lib/notify/inbound";
import { isSimSms, saveSimMessage, simAppNumber } from "@/lib/notify/sim";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SimReply = z.object({
  from: z.string().trim().regex(/^\+?[0-9]{6,16}$/, "from must be a phone number"),
  body: z.string().trim().min(1).max(1600),
});

// POST {from, body}: a reply typed on the simulated phone. Runs exactly what the Twilio webhook
// (/api/sms) runs, minus the Twilio signature check, and only while SMS_MODE=sim.
export async function POST(req: Request) {
  if (!isSimSms()) return NextResponse.json({ error: "sim mode is off (set SMS_MODE=sim)" }, { status: 404 });
  const parsed = SimReply.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  const { from, body } = parsed.data;

  await saveSimMessage({ to: simAppNumber(), from, body, direction: "in" });
  const result = await handleInboundMessage({ phone: from, body, channel: "sms" });
  return NextResponse.json({ ok: true, result });
}
