import { TwilioInbound, twilioSignatureOk } from "@/lib/notify/twilio-signature";
import { handleInboundSms } from "@/lib/notify/inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const twiml = () =>
  new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "Content-Type": "text/xml" },
  });

// Twilio inbound SMS/MMS webhook (form-encoded: From, Body, NumMedia, MediaUrl0, ...)
// The logic lives in lib/notify/inbound.ts so the simulated phone (/api/sim/reply) runs the same code.
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => (params[k] = String(v)));

  if (!twilioSignatureOk(req, params)) return new Response("bad signature", { status: 403 });

  const parsed = TwilioInbound.safeParse(params);
  if (!parsed.success) {
    console.warn("[sms] ignoring malformed webhook", parsed.error.issues);
    return twiml();
  }
  const { From: phone, Body, NumMedia, MediaUrl0 } = parsed.data;
  await handleInboundSms({ phone, body: Body, mediaUrl: NumMedia > 0 ? MediaUrl0 : undefined });
  return twiml();
}
