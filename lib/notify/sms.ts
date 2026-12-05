import twilio from "twilio";
import { deps } from "@/lib/payout/deps";
import { demoIds, isDemo } from "@/lib/payout/demo";
import { texts, usd } from "./messages";
import { isSimSms, saveSimMessage, simAppNumber } from "./sim";

export type Channel = "sms" | "whatsapp";
export type WorkCheckTx = { merchant: string; amount: number };
/** template: Twilio wanted a template (21654/63016), so the WhatsApp went out as ContentSid instead of free text */
export type SentSms = { to: string; body: string; sid: string; mocked: boolean; channel?: Channel; error?: string; template?: boolean };
export type SmsTransport = (to: string, body: string, channel: Channel) => Promise<{ sid: string }>;

/** "+1 (555) 123-4567", "5551234567", "whatsapp:+15551234567" -> "+15551234567" */
export function normPhone(raw: string): string {
  const d = raw.replace(/^whatsapp:/i, "").replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  return `+${d}`;
}

/** Twilio WhatsApp sandbox: the number to message and the "join <code>" phrase. */
export function whatsappConfig() {
  const from = (process.env.TWILIO_WHATSAPP_FROM ?? "").replace(/^whatsapp:/i, "").trim();
  const digits = from.replace(/\D/g, "");
  const code = (process.env.TWILIO_SANDBOX_CODE ?? "").replace(/^join\s+/i, "").trim();
  return {
    from: digits ? `+${digits}` : "",
    code,
    ready: Boolean(digits && code),
    joinUrl: digits && code ? `https://wa.me/${digits}?text=${encodeURIComponent(`join ${code}`)}` : "",
  };
}

const hasCreds = () => Boolean(process.env.TWILIO_SID && process.env.TWILIO_TOKEN);
/** Can this channel really send? (keys + a sender number for it) */
export const canSend = (channel: Channel) =>
  hasCreds() && Boolean(channel === "whatsapp" ? whatsappConfig().from : process.env.TWILIO_NUMBER);

export const smsIsMocked = () => !canSend("sms");

let client: ReturnType<typeof twilio> | null = null;
const twilioClient = () => (client ??= twilio(process.env.TWILIO_SID, process.env.TWILIO_TOKEN));
/** tests: a fake Twilio client. pass null to restore. */
export function setTwilioClient(c: unknown) {
  client = c as ReturnType<typeof twilio> | null;
}

/** Twilio's "outside the 24h window, send a template" errors */
const NEEDS_TEMPLATE = new Set([21654, 63016]);
/** Approved WhatsApp template used when free text isn't allowed. TWILIO_WHATSAPP_TEMPLATE_SID overrides. */
export const whatsappTemplateSid = () => process.env.TWILIO_WHATSAPP_TEMPLATE_SID?.trim() || "HXfe5ab5f00277942d4d4200328b4d403c";

type Sent = { sid: string; template?: boolean; error?: string };

/**
 * WhatsApp: From whatsapp:<TWILIO_WHATSAPP_FROM>, To whatsapp:+1XXXXXXXXXX. Free text first (allowed inside the
 * 24h window after the phone last wrote in); if Twilio says it needs a template (21654 now, or 63016 once
 * the message fails a moment later), resend with ContentSid so a message always arrives.
 */
async function sendWhatsApp(to: string, body: string): Promise<Sent> {
  const c = twilioClient();
  const addr = { to: `whatsapp:${to}`, from: `whatsapp:${whatsappConfig().from}` };
  try {
    const msg = await c.messages.create({ ...addr, body });
    watchForTemplateFailure(msg.sid, to, body);
    return { sid: msg.sid };
  } catch (err) {
    const e = err as { code?: number; message?: string };
    if (!e?.code || !NEEDS_TEMPLATE.has(e.code)) throw err;
    console.warn(`[whatsapp] free text to ${to} refused (${e.code}), sending template ${whatsappTemplateSid()}`);
    const msg = await c.messages.create({ ...addr, contentSid: whatsappTemplateSid() });
    return { sid: msg.sid, template: true, error: `${e.code} ${e.message ?? ""}`.trim().slice(0, 300) };
  }
}

/** 63016 arrives after the send was accepted: check the status for a few seconds and fall back to the template. */
function watchForTemplateFailure(sid: string, to: string, body: string) {
  const check = async () => {
    const c = twilioClient();
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const m = await c.messages(sid).fetch();
      if (m.status === "failed" || m.status === "undelivered") {
        const code = Number(m.errorCode) || 0;
        await markMessage(sid, `${code} ${m.errorMessage ?? m.status}`.trim());
        if (!NEEDS_TEMPLATE.has(code)) return;
        const t = await c.messages.create({ to: `whatsapp:${to}`, from: `whatsapp:${whatsappConfig().from}`, contentSid: whatsappTemplateSid() });
        console.info(`[whatsapp] ${sid} failed ${code}, sent template -> ${to}: ${t.sid}`);
        await logMessage({ to, body, channel: "whatsapp", sid: t.sid, mocked: false, template: true, error: `${code} on ${sid}` });
        return;
      }
      if (m.status === "delivered" || m.status === "read") return;
    }
  };
  const run = () => check().catch((e) => console.error(`[whatsapp] status check for ${sid} failed`, e));
  // after the response on Vercel (keeps the function alive); plain fire-and-forget elsewhere
  import("next/server")
    .then(({ after }) => after(run))
    .catch(() => void run());
}

const twilioTransport = async (to: string, body: string, channel: Channel): Promise<Sent> => {
  if (channel === "whatsapp") return sendWhatsApp(to, body);
  const msg = await twilioClient().messages.create({ to, from: process.env.TWILIO_NUMBER!, body });
  return { sid: msg.sid };
};

const on = (v?: string) => /^(1|true|yes|on)$/i.test(v ?? "");
/**
 * DEMO_MODE never texts random numbers: SMS stays simulated (DEMO_REAL_SMS=1 for verified numbers).
 * WhatsApp is only used by phones that opted in and joined the sandbox, so it sends for real when configured.
 * DEMO_MOCK_TEXTS=1 simulates everything.
 */

/** MESSAGING_ENABLED=true turns texts back on. Off (the default): nothing leaves the app, no Twilio calls. */
export const messagingEnabled = () => on(process.env.MESSAGING_ENABLED);

export function realSend(channel: Channel): boolean {
  if (!messagingEnabled()) return false;
  if (on(process.env.DEMO_MOCK_TEXTS) || !canSend(channel)) return false;
  if (isDemo() && channel === "sms") return on(process.env.DEMO_REAL_SMS);
  return true;
}

let override: SmsTransport | null = null;

/** tests: capture texts instead of sending them. pass null to restore. */
export function setSmsTransport(t: SmsTransport | null) {
  override = t;
}

export const formatUsd = usd;

// ---- per-phone channel (collection "channels"): set when a phone opts in to WhatsApp ----

export async function setChannel(phone: string, channel: Channel): Promise<void> {
  try {
    const p = normPhone(phone);
    await (await deps.db())
      .collection("channels")
      .updateOne({ phone: p }, { $set: { phone: p, channel, updatedAt: deps.now().toISOString() } }, { upsert: true });
  } catch (err) {
    console.error("[notify] could not save channel", err);
  }
}

async function savedChannel(phone: string): Promise<Channel | null> {
  try {
    const row = await (await deps.db()).collection("channels").findOne({ phone: normPhone(phone) });
    return row?.channel === "whatsapp" || row?.channel === "sms" ? row.channel : null;
  } catch {
    return null;
  }
}

/**
 * The channel a text to this phone really goes out on.
 * - Opted into WhatsApp: WhatsApp.
 * - Otherwise, if SMS would only be simulated here (DEMO_MODE, no TWILIO_NUMBER) but WhatsApp can
 *   really send (TWILIO_SID + TWILIO_TOKEN + TWILIO_WHATSAPP_FROM): WhatsApp. A configured Twilio never
 *   silently simulates. (The sandbox's own "join" message never reaches our webhook, so we can't wait for it.)
 * - Else SMS.
 */
export async function channelFor(phone: string): Promise<Channel> {
  const saved = await savedChannel(phone);
  if (saved === "whatsapp") return "whatsapp";
  // SMS_MODE=sim is a deliberate choice: those texts go to the /phone simulator
  if (realSend("whatsapp") && !isSimSms() && !realSend("sms")) return "whatsapp";
  return "sms";
}

/** Outbound text log (collection "messages") so the dashboard can show what was sent. Never throws. */
async function markMessage(sid: string, error: string) {
  try {
    await (await deps.db()).collection("messages").updateOne({ sid }, { $set: { error } });
  } catch {
    // logging only
  }
}

async function logMessage(m: SentSms) {
  try {
    await (await deps.db()).collection("messages").insertOne({ ...m, createdAt: deps.now().toISOString() });
  } catch {
    // logging only
  }
}

/**
 * Send a text on the phone's channel (WhatsApp if it opted in, SMS otherwise) and log it.
 * Real sends need Twilio keys plus a sender for that channel (see realSend); otherwise it logs instead.
 * Never throws.
 */
export async function sendSms(to: string, body: string, channel?: Channel): Promise<SentSms> {
  const ch = channel ?? (await channelFor(to));
  const sent = await deliver(to, body, ch);
  await logMessage(sent);
  return sent;
}

async function deliver(to: string, body: string, channel: Channel): Promise<SentSms> {
  const base = { to, body, channel };
  try {
    if (override) return { ...base, ...(await override(to, body, channel)), mocked: true };
    if (!messagingEnabled()) return { ...base, sid: isDemo() ? demoIds.twilioSid() : `mock_${Date.now()}`, mocked: true };
    // SMS_MODE=sim: SMS goes to the /phone page (sim_messages) instead of Twilio. WhatsApp is left
    // alone, so phones that joined the sandbox still get real WhatsApp messages.
    if (channel === "sms" && isSimSms()) {
      await saveSimMessage({ to, from: simAppNumber(), body, direction: "out" });
      return { ...base, sid: `sim_${crypto.randomUUID()}`, mocked: true };
    }
    if (!realSend(channel)) {
      console.log(`[${channel}:${isDemo() ? "demo" : "mock"}] -> ${to}: ${body}`);
      return { ...base, sid: isDemo() ? demoIds.twilioSid() : `mock_${Date.now()}`, mocked: true };
    }
    try {
      const sent = await twilioTransport(to, body, channel);
      console.info(`[${channel}] sent via twilio -> ${to}: ${sent.sid}${sent.template ? " (template)" : ""}`);
      return { ...base, ...sent, mocked: false };
    } catch (first) {
      // 63015/21608 etc: not joined / unverified. Retrying won't help.
      const code = (first as { code?: number })?.code;
      if (code && code >= 21000 && code < 64000) throw first;
      console.warn(`[${channel}] send to ${to} failed, retrying once`, first);
      await new Promise((r) => setTimeout(r, 400));
      return { ...base, ...(await twilioTransport(to, body, channel)), mocked: false };
    }
  } catch (err) {
    // a failed text must never undo or block a payout that already happened
    console.error(`[${channel}] send to ${to} failed`, err);
    const e = err as { code?: number; message?: string };
    return { ...base, sid: "failed", mocked: false, error: `${e?.code ? `${e.code} ` : ""}${e?.message ?? String(err)}`.slice(0, 300) };
  }
}

/** "You spent $X at MERCHANT. Work expense? Reply Y or N" */
export function sendWorkCheck(phone: string, tx: WorkCheckTx) {
  return sendSms(phone, texts.workCheck(tx.amount, tx.merchant));
}
