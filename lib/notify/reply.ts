// An employee's Y/N answer to "Work expense?". Shared by the Twilio webhook (/api/sms) and the
// dashboard's employee view, so both paths go through the same claim -> feedback -> reimburse.
import { deps } from "@/lib/payout/deps";
import { startReimbursement, type ReimburseOutcome } from "@/lib/payout/reimburse";
import { mark } from "@/lib/payout/timing";
import { texts } from "./messages";
import { sendSms } from "./sms";

const YES = /^(y|yes|yeah|yep|ok|work)\b/i;
const NO = /^(n|no|nope|nah|personal)\b/i;

export type ReplyResult =
  | { handled: false; why: "unknown_employee" | "unclear_answer" | "nothing_pending" | "already_answered" }
  | { handled: true; answer: "work"; transactionId: string; result: ReimburseOutcome }
  | { handled: true; answer: "personal"; transactionId: string };

export function parseAnswer(text: string): "work" | "personal" | null {
  const t = text.trim();
  if (YES.test(t)) return "work";
  if (NO.test(t)) return "personal";
  return null;
}

/**
 * @param transactionId answer a specific charge (dashboard). Omitted (SMS) = latest unsure charge.
 */
export async function handleReply(
  phone: string,
  text: string,
  opts: { channel?: "sms" | "whatsapp" | "web"; transactionId?: string } = {},
): Promise<ReplyResult> {
  const c = await deps.collections();
  const employee = await c.employees.findOne({ phone });
  if (!employee) return { handled: false, why: "unknown_employee" };

  const answer = parseAnswer(text);
  if (!answer) {
    await sendSms(phone, texts.replyYN());
    return { handled: false, why: "unclear_answer" };
  }

  const tx = await c.transactions.findOne(
    opts.transactionId
      ? { id: opts.transactionId, employeeId: employee.id, status: "unsure" }
      : { employeeId: employee.id, status: "unsure" },
    { sort: { timestamp: -1 } },
  );
  if (!tx) {
    if (!opts.transactionId) await sendSms(phone, texts.nothingPending());
    return { handled: false, why: opts.transactionId ? "already_answered" : "nothing_pending" };
  }

  // Claim it first so a double "Y" (or SMS + web at once) can't pay twice.
  const claimed = await c.transactions.updateOne({ id: tx.id, status: "unsure" }, { $set: { status: answer } });
  if (claimed.modifiedCount !== 1) return { handled: false, why: "already_answered" };
  await mark(tx.id, "reply_received");

  await c.feedback.insertOne({
    transactionId: tx.id,
    employeeId: employee.id,
    answer,
    channel: opts.channel ?? "sms",
    createdAt: deps.now().toISOString(),
  });

  if (answer === "personal") {
    await sendSms(phone, texts.markedPersonal(tx.amount, tx.merchant));
    return { handled: true, answer, transactionId: tx.id };
  }
  const result = await startReimbursement({ ...tx, status: "work" }, employee);
  return { handled: true, answer, transactionId: tx.id, result };
}
