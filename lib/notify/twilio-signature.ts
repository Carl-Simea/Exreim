import twilio from "twilio";

// Twilio signs the public URL it called. Behind ngrok/vercel req.url may not match,
// so prefer PUBLIC_BASE_URL, then forwarded headers.
export function publicUrl(req: Request): string {
  const u = new URL(req.url);
  const base = process.env.PUBLIC_BASE_URL;
  if (base) return base.replace(/\/$/, "") + u.pathname + u.search;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return `${proto}://${host}${u.pathname}${u.search}`;
}

/**
 * Required whenever TWILIO_TOKEN is set (i.e. any real deployment).
 * TWILIO_SKIP_SIGNATURE=1 is only for curl-ing the webhook locally.
 */
export function twilioSignatureOk(req: Request, params: Record<string, string>): boolean {
  const token = process.env.TWILIO_TOKEN;
  if (!token || process.env.TWILIO_SKIP_SIGNATURE === "1") return true;
  const sig = req.headers.get("x-twilio-signature");
  if (!sig) return false;
  return twilio.validateRequest(token, sig, publicUrl(req), params);
}
