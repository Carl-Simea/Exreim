import twilio from "twilio";
import { deps } from "@/lib/payout/deps";
import { demoIds, isDemo } from "@/lib/payout/demo";
import { texts, usd } from "./messages";
import { isSimSms, saveSimMessage, simAppNumber } from "./sim";

export type WorkCheckTx = { merchant: string; amount: number };
export type SentSms = { to: string; body: string; sid: string; mocked: boolean };
export type SmsTransport = (to: string, body: string) => Promise<{ sid: string }>;

export const smsIsMocked = () =>
  !process.env.TWILIO_SID || !process.env.TWILIO_TOKEN || !process.env.TWILIO_NUMBER;

let client: ReturnType<typeof twilio> | null = null;
const twilioTransport: SmsTransport = async (to, body) => {
  client ??= twilio(process.env.TWILIO_SID, process.env.TWILIO_TOKEN);
  const msg = await client.messages.create({ to, from: process.env.TWILIO_NUMBER!, body });
  return { sid: msg.sid };
};

let override: SmsTransport | null = null;

/** tests: capture texts instead of sending them. pass null to restore. */
export function setSmsTransport(t: SmsTransport | null) {
  override = t;
}

export const formatUsd = usd;

/** Outbound text log (collection "messages") so the dashboard can show what was sent. Never throws. */
async function logMessage(m: SentSms) {
  try {
    await (await deps.db()).collection("messages").insertOne({ ...m, createdAt: deps.now().toISOString() });
  } catch {
    // logging only
  }
}

/** Send any SMS (and log it). Logs instead of sending when Twilio keys are missing. Never throws. */
export async function sendSms(to: string, body: string): Promise<SentSms> {
  const sent = await deliver(to, body);
  await logMessage(sent);
  return sent;
}

async function deliver(to: string, body: string): Promise<SentSms> {
  try {
    if (override) return { to, body, ...(await override(to, body)), mocked: true };
    // SMS_MODE=sim: the text goes to the /phone page (sim_messages) instead of Twilio
    if (isSimSms()) {
      await saveSimMessage({ to, from: simAppNumber(), body, direction: "out" });
      return { to, body, sid: `sim_${crypto.randomUUID()}`, mocked: true };
    }
    if (isDemo()) {
      console.log(`[sms:demo] -> ${to}: ${body}`);
      return { to, body, sid: demoIds.twilioSid(), mocked: true };
    }
    if (smsIsMocked()) {
      console.log(`[sms:mock] -> ${to}: ${body}`);
      return { to, body, sid: `mock_${Date.now()}`, mocked: true };
    }
    try {
      return { to, body, ...(await twilioTransport(to, body)), mocked: false };
    } catch (first) {
      console.warn(`[sms] send to ${to} failed, retrying once`, first);
      await new Promise((r) => setTimeout(r, 400));
      return { to, body, ...(await twilioTransport(to, body)), mocked: false };
    }
  } catch (err) {
    // a failed text must never undo or block a payout that already happened
    console.error(`[sms] send to ${to} failed`, err);
    return { to, body, sid: "failed", mocked: false };
  }
}

/** "You spent $X at MERCHANT. Work expense? Reply Y or N" */
export function sendWorkCheck(phone: string, tx: WorkCheckTx) {
  return sendSms(phone, texts.workCheck(tx.amount, tx.merchant));
}
