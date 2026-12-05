// What happens when a text comes in. Shared by the real Twilio webhook (/api/sms) and the
// simulated phone (/api/sim/reply), so both run exactly the same logic.
import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { rateLimit, SMS_LIMIT } from "@/lib/notify/ratelimit";
import { deps } from "@/lib/payout/deps";
import { decide, pendingForManager } from "@/lib/payout/approvals";
import { handleReply, type ReplyResult } from "@/lib/notify/reply";
import { handleReceiptImage, waitingReceiptFor } from "@/lib/payout/reimburse";

const YES = /^(y|yes|yeah|yep|ok|approve|approved|work)\b/i;
const NO = /^(n|no|nope|nah|decline|declined|deny|personal)\b/i;

export type InboundSms = { phone: string; body: string; mediaUrl?: string };

export type InboundResult =
  | { kind: "rate_limited" }
  | { kind: "manager_decision"; payoutId: string; approved: boolean; ok: boolean }
  | { kind: "unknown_sender" }
  | { kind: "receipt_image" }
  | { kind: "receipt_reminder"; transactionId: string }
  | { kind: "reply"; result: ReplyResult };

export async function handleInboundSms({ phone, body, mediaUrl }: InboundSms): Promise<InboundResult> {
  // over the limit: drop silently (replying would just feed a loop)
  if (!(await rateLimit(`sms:${phone}`, SMS_LIMIT.limit, SMS_LIMIT.windowMs)).ok) return { kind: "rate_limited" };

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
  return { kind: "reply", result: await handleReply(phone, text, { channel: "sms" }) };
}
