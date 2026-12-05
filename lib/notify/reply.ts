// Handles an employee's Y/N answer to "Work expense?". Shared by the Twilio webhook
// (/api/sms) and the dashboard's employee view, so both paths behave the same.
import { collections } from "@/lib/db";
import { reimburse, type ReimburseResult } from "@/lib/payout/reimburse";
import { sendSms } from "./sms";

const YES = /^(y|yes|yeah|yep|work)\b/i;
const NO = /^(n|no|nope|personal)\b/i;

export type ReplyResult =
  | { handled: false; why: "unknown_employee" | "unclear_answer" | "nothing_pending" | "already_answered" }
  | { handled: true; answer: "work"; transactionId: string; result: ReimburseResult | null }
  | { handled: true; answer: "personal"; transactionId: string };

export function parseAnswer(text: string): "work" | "personal" | null {
  const t = text.trim();
  if (YES.test(t)) return "work";
  if (NO.test(t)) return "personal";
  return null;
}

/**
 * @param transactionId answer a specific charge; omitted (SMS) = the employee's latest unsure charge
 */
export async function handleReply(
  phone: string,
  text: string,
  opts: { channel?: "sms" | "web"; transactionId?: string } = {},
): Promise<ReplyResult> {
  const c = await collections();
  const employee = await c.employees.findOne({ phone });
  if (!employee) return { handled: false, why: "unknown_employee" };

  const answer = parseAnswer(text);
  if (!answer) {
    await sendSms(phone, "Reply Y if it was a work expense or N if it was personal.");
    return { handled: false, why: "unclear_answer" };
  }

  const tx = await c.transactions.findOne(
    opts.transactionId
      ? { id: opts.transactionId, employeeId: employee.id, status: "unsure" }
      : { employeeId: employee.id, status: "unsure" },
    { sort: { timestamp: -1 } },
  );
  if (!tx) {
    if (!opts.transactionId) await sendSms(phone, "Nothing waiting on you right now.");
    return { handled: false, why: opts.transactionId ? "already_answered" : "nothing_pending" };
  }

  // Claim it first so a double "Y" (or SMS + web at once) can't pay twice.
  const claimed = await c.transactions.updateOne(
    { id: tx.id, status: "unsure" },
    { $set: { status: answer } },
  );
  if (claimed.modifiedCount !== 1) return { handled: false, why: "already_answered" };

  await c.feedback.insertOne({
    transactionId: tx.id,
    employeeId: employee.id,
    answer,
    channel: opts.channel ?? "sms",
    createdAt: new Date().toISOString(),
  });

  if (answer === "personal") return { handled: true, answer, transactionId: tx.id };
  const result = await reimburse({ ...tx, status: "work" }, phone);
  return { handled: true, answer, transactionId: tx.id, result };
}
