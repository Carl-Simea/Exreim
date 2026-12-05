import { handleTwilioInbound } from "@/lib/notify/inbound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Twilio WhatsApp sandbox webhook ("When a message comes in"). Same Y/N logic as /api/sms.
export const POST = handleTwilioInbound;
