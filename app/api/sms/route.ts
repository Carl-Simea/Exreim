import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { rateLimit, SMS_LIMIT } from "@/lib/notify/ratelimit";
import { TwilioInbound, twilioSignatureOk } from "@/lib/notify/twilio-signature";
import { deps } from "@/lib/payout/deps";
import { decide, pendingForManager } from "@/lib/payout/approvals";
import { handleReply } from "@/lib/notify/reply";
import { handleReceiptImage, waitingReceiptFor } from "@/lib/payout/reimburse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YES = /^(y|yes|yeah|yep|ok|approve|approved|work)\b/i;
const NO = /^(n|no|nope|nah|decline|declined|deny|personal)\b/i;

const twiml = () =>
  new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "Content-Type": "text/xml" },
  });

// Twilio inbound SMS/MMS webhook (form-encoded: From, Body, NumMedia, MediaUrl0, ...)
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

  // over the limit: drop silently (replying would just feed a loop)
  if (!(await rateLimit(`sms:${phone}`, SMS_LIMIT.limit, SMS_LIMIT.windowMs)).ok) return twiml();

  const text = Body.trim();
  const isYes = YES.test(text);
  const isNo = !isYes && NO.test(text);
  const mediaUrl = NumMedia > 0 ? MediaUrl0 : undefined;

  // 1. manager answering an approval request
  if ((isYes || isNo) && !mediaUrl) {
    const pending = await pendingForManager(phone);
    if (pending) {
      const r = await decide(pending.id, isYes, `sms:${phone}`);
      if (r.ok) {
        const emp = await (await deps.collections()).employees.findOne({ id: pending.employeeId });
        await sendSms(
          phone,
          isYes
            ? texts.managerConfirmApproved(emp?.name ?? "", pending.amount)
            : texts.managerConfirmDeclined(emp?.name ?? "", pending.amount),
        );
      }
      return twiml();
    }
  }

  const c = await deps.collections();
  const employee = await c.employees.findOne({ phone });
  if (!employee) return twiml();

  // 2. receipt photo
  if (mediaUrl) {
    await handleReceiptImage(employee, mediaUrl);
    return twiml();
  }

  // 3. Y/N on the latest unsure charge. Anything else (or nothing unsure) while a receipt is
  //    outstanding gets a reminder about the receipt instead of a generic answer.
  const hasUnsure = await c.transactions.findOne({ employeeId: employee.id, status: "unsure" });
  if (!hasUnsure || (!isYes && !isNo)) {
    const waiting = await waitingReceiptFor(employee.id);
    const wtx = waiting && (await c.transactions.findOne({ id: waiting.transactionId }));
    if (wtx) {
      await sendSms(phone, texts.stillNeedReceipt(wtx.amount, wtx.merchant));
      return twiml();
    }
  }
  await handleReply(phone, text, { channel: "sms" });
  return twiml();
}
