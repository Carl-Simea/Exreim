import twilio from "twilio";
import { handleReply } from "@/lib/notify/reply";
import { appUrl } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const twiml = () =>
  new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "Content-Type": "text/xml" },
  });

// Twilio signs the public URL it called. Behind ngrok/vercel, req.url may not match,
// so prefer PUBLIC_BASE_URL, then forwarded headers.
function publicUrl(req: Request): string {
  const u = new URL(req.url);
  if (process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_BASE_URL) return appUrl() + u.pathname + u.search;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return `${proto}://${host}${u.pathname}${u.search}`;
}

// Twilio inbound SMS webhook (form-encoded: From, Body, ...)
export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => (params[k] = String(v)));

  const token = process.env.TWILIO_TOKEN;
  if (token && process.env.TWILIO_SKIP_SIGNATURE !== "1") {
    const sig = req.headers.get("x-twilio-signature") ?? "";
    if (!twilio.validateRequest(token, sig, publicUrl(req), params)) {
      return new Response("bad signature", { status: 403 });
    }
  }

  const phone = params.From?.trim();
  const text = (params.Body ?? "").trim();
  if (!phone) return twiml();

  await handleReply(phone, text, { channel: "sms" });
  return twiml();
}
