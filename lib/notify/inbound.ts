import { sendSms, setChannel, type Channel } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { rateLimit, SMS_LIMIT } from "@/lib/notify/ratelimit";
import { TwilioInbound, twilioSignatureOk } from "@/lib/notify/twilio-signature";
import { deps } from "@/lib/payout/deps";
import { decide, pendingForManager } from "@/lib/payout/approvals";
import { handleReply, type ReplyResult } from "@/lib/notify/reply";
import { handleReceiptImage, waitingReceiptFor } from "@/lib/payout/reimburse";

const YES = /^(y|yes|yeah|yep|ok|approve|approved|work)\b/i;
const NO = /^(n|no|nope|nah|decline|declined|deny|personal)\b/i;

const twiml = () =>
  new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', {
    headers: { "Content-Type": "text/xml" },
  });

/**
 * Twilio inbound webhook for SMS and WhatsApp (form-encoded: From, Body, NumMedia, MediaUrl0, ...).
 * WhatsApp sends From as "whatsapp:+1555...": the prefix is stripped, the phone is switched to the
 * WhatsApp channel, and from there it's the exact same Y/N logic as SMS.
 */
export async function handleTwilioInbound(req: Request): Promise<Response> {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => (params[k] = String(v)));

  if (!twilioSignatureOk(req, params)) return new Response("bad signature", { status: 403 });

  const channel: Channel = /^whatsapp:/i.test(params.From ?? "") ? "whatsapp" : "sms";
  const parsed = TwilioInbound.safeParse({ ...params, From: (params.From ?? "").replace(/^whatsapp:/i, "") });
  if (!parsed.success) {
    console.warn(`[${channel}] ignoring malformed webhook`, parsed.error.issues);
    return twiml();
  }
  const { From: phone, Body, NumMedia, MediaUrl0 } = parsed.data;
  await handleInboundMessage({ phone, body: Body, mediaUrl: NumMedia > 0 ? MediaUrl0 : undefined, channel });
  return twiml();
}

export type InboundMessage = { phone: string; body: string; mediaUrl?: string; channel: Channel };

export type InboundResult =
  | { kind: "rate_limited" }
  | { kind: "manager_decision"; payoutId: string; approved: boolean; ok: boolean }
  | { kind: "unknown_sender" }
  | { kind: "receipt_image" }
  | { kind: "receipt_reminder"; transactionId: string }
  | { kind: "reply"; result: ReplyResult };

/**
 * Everything after the webhook is parsed and verified. Shared by the Twilio webhooks
 * (/api/sms, /api/whatsapp) and the simulated phone (/api/sim/reply), so all run the same logic.
 */
export async function handleInboundMessage({ phone, body, mediaUrl, channel }: InboundMessage): Promise<InboundResult> {
  // over the limit: drop silently (replying would just feed a loop)
  if (!(await rateLimit(`sms:${phone}`, SMS_LIMIT.limit, SMS_LIMIT.windowMs)).ok) return { kind: "rate_limited" };

  // answer on the channel they last wrote from (a WhatsApp message also means they joined the sandbox)
  await setChannel(phone, channel);

  const text = body.trim();
  const isYes = YES.test(text);
  const isNo = !isYes && NO.test(text);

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
      return { kind: "manager_decision", payoutId: pending.id, approved: isYes, ok: r.ok };
    }
  }

  const c = await deps.collections();
  const employee = await c.employees.findOne({ phone });
  if (!employee) return { kind: "unknown_sender" };

  // 2. receipt photo
  if (mediaUrl) {
    await handleReceiptImage(employee, mediaUrl);
    return { kind: "receipt_image" };
  }

  // 3. Y/N on the latest unsure charge. Anything else (or nothing unsure) while a receipt is
  //    outstanding gets a reminder about the receipt instead of a generic answer.
  const hasUnsure = await c.transactions.findOne({ employeeId: employee.id, status: "unsure" });
  if (!hasUnsure || (!isYes && !isNo)) {
    const waiting = await waitingReceiptFor(employee.id);
    const wtx = waiting && (await c.transactions.findOne({ id: waiting.transactionId }));
    if (wtx) {
      await sendSms(phone, texts.stillNeedReceipt(wtx.amount, wtx.merchant));
      return { kind: "receipt_reminder", transactionId: wtx.id };
    }
  }
  return { kind: "reply", result: await handleReply(phone, text, { channel }) };
}
