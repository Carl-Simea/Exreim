import twilio from "twilio";
import { getDb } from "@/lib/db";

export type WorkCheckTx = {
  merchant: string;
  amount: number;
};

const SID = process.env.TWILIO_SID;
const TOKEN = process.env.TWILIO_TOKEN;
const FROM = process.env.TWILIO_NUMBER;

export const smsIsMocked = !SID || !TOKEN || !FROM;

let client: ReturnType<typeof twilio> | null = null;
function getClient() {
  if (!client) client = twilio(SID, TOKEN);
  return client;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** Send any SMS. Logs instead of sending when Twilio keys are missing. */
export async function sendSms(to: string, body: string): Promise<{ sid: string; mocked: boolean }> {
  let out: { sid: string; mocked: boolean };
  if (smsIsMocked) {
    console.log(`[sms:mock] -> ${to}: ${body}`);
    out = { sid: `mock_${Date.now()}`, mocked: true };
  } else {
    const msg = await getClient().messages.create({ to, from: FROM!, body });
    out = { sid: msg.sid, mocked: false };
  }
  await logMessage(to, body, out);
  return out;
}

/** Outbound text log (collection "messages") so the dashboard can show what was sent. Never throws. */
async function logMessage(to: string, body: string, r: { sid: string; mocked: boolean }) {
  try {
    await (await getDb()).collection("messages").insertOne({ to, body, ...r, createdAt: new Date().toISOString() });
  } catch {
    // logging only
  }
}

/** "You spent $X at MERCHANT. Work expense? Reply Y or N" */
export async function sendWorkCheck(phone: string, tx: WorkCheckTx) {
  const body = `You spent ${formatUsd(tx.amount)} at ${tx.merchant}. Work expense? Reply Y or N`;
  return sendSms(phone, body);
}

/** "Paid back $X <link>" */
export async function sendPaidBack(phone: string, amount: number, link?: string) {
  const body = link ? `Paid back ${formatUsd(amount)} ${link}` : `Paid back ${formatUsd(amount)}`;
  return sendSms(phone, body);
}
