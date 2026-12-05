import { handleTwilioInbound } from "@/lib/notify/inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Twilio inbound SMS/MMS webhook. Also takes WhatsApp ("whatsapp:+1..." senders) if pointed here.
export const POST = handleTwilioInbound;
