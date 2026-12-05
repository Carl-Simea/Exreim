import { z } from "zod";
import twilio from "twilio";

// Twilio signs the public URL it called. Behind ngrok/vercel req.url may not match,
// so prefer NEXT_PUBLIC_APP_URL (set per Vercel environment), then forwarded headers.
export function publicUrl(req: Request): string {
  const u = new URL(req.url);
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_BASE_URL;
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

// Twilio inbound webhook fields we use. Everything else Twilio sends is ignored.
// MediaUrl0 must be Twilio's own media host: we fetch it with our credentials, so never
// let a forged webhook point that fetch somewhere else.
export const TwilioInbound = z.object({
  From: z.string().trim().regex(/^\+?[0-9]{6,16}$/, "From must be a phone number"),
  Body: z.string().max(1600).default(""),
  NumMedia: z.coerce.number().int().min(0).max(10).default(0),
  MediaUrl0: z
    .url()
    .refine((u) => {
      const h = new URL(u).hostname;
      return new URL(u).protocol === "https:" && (h === "api.twilio.com" || h.endsWith(".twilio.com") || h.endsWith(".twiliocdn.com"));
    }, "media must come from twilio")
    .optional(),
  MediaContentType0: z.string().max(100).optional(),
});
export type TwilioInbound = z.infer<typeof TwilioInbound>;
