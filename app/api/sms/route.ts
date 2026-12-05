import twilio from "twilio";
import { collections } from "@/lib/db";
import { sendSms } from "@/lib/notify/sms";
import { reimburse } from "@/lib/payout/reimburse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YES = /^(y|yes|yeah|yep|work)\b/i;
const NO = /^(n|no|nope|personal)\b/i;

const twiml = () =>
  new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "Content-Type": "text/xml" },
  });

// Twilio signs the public URL it called. Behind ngrok/vercel, req.url may not match,
// so prefer PUBLIC_BASE_URL, then forwarded headers.
function publicUrl(req: Request): string {
  const u = new URL(req.url);
  const base = process.env.PUBLIC_BASE_URL;
  if (base) return base.replace(/\/$/, "") + u.pathname + u.search;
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

  const c = await collections();
  const employee = await c.employees.findOne({ phone });
  if (!employee) return twiml();

  const isYes = YES.test(text);
  const isNo = !isYes && NO.test(text);
  if (!isYes && !isNo) {
    await sendSms(phone, "Reply Y if it was a work expense or N if it was personal.");
    return twiml();
  }

  const tx = await c.transactions.findOne(
    { employeeId: employee.id, status: "unsure" },
    { sort: { timestamp: -1 } },
  );
  if (!tx) {
    await sendSms(phone, "Nothing waiting on you right now.");
    return twiml();
  }

  await c.feedback.insertOne({
    transactionId: tx.id,
    employeeId: employee.id,
    answer: isYes ? "work" : "personal",
    channel: "sms",
    createdAt: new Date().toISOString(),
  });

  if (isNo) {
    await c.transactions.updateOne({ id: tx.id }, { $set: { status: "personal" } });
    return twiml();
  }

  // Claim it first so a double "Y" can't pay twice.
  const claimed = await c.transactions.updateOne({ id: tx.id, status: "unsure" }, { $set: { status: "work" } });
  if (claimed.modifiedCount === 1) {
    await reimburse({ ...tx, status: "work" }, phone);
  }
  return twiml();
}
