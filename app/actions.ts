"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { collections, getDb } from "@/lib/db";
import { seedDatabase } from "@/lib/seed";
import { buildSimulation, type SimCharge } from "@/lib/simulate";
import { approvePayout, rejectPayout, type ApprovalResult } from "@/lib/payout/approve";
import { handleReply, type ReplyResult } from "@/lib/notify/reply";

const TxId = z.string().min(1).max(100);
const Answer = z.enum(["work", "personal"]);

type ActionError = { ok: false; error: string };

function fail(e: unknown): ActionError {
  console.error("[action]", e);
  return { ok: false, error: e instanceof Error ? e.message : "something went wrong" };
}

export async function approveCharge(transactionId: string): Promise<ApprovalResult> {
  const id = TxId.safeParse(transactionId);
  if (!id.success) return { ok: false, error: "bad transaction id" };
  try {
    const r = await approvePayout(id.data);
    revalidatePath("/");
    return r;
  } catch (e) {
    return fail(e);
  }
}

export async function rejectCharge(transactionId: string): Promise<ApprovalResult> {
  const id = TxId.safeParse(transactionId);
  if (!id.success) return { ok: false, error: "bad transaction id" };
  try {
    const r = await rejectPayout(id.data);
    revalidatePath("/");
    return r;
  } catch (e) {
    return fail(e);
  }
}

/** Employee answers "was this for work?" from the dashboard (same path as an SMS reply). */
export async function answerQuestion(
  transactionId: string,
  answer: "work" | "personal",
): Promise<{ ok: true; result: ReplyResult } | ActionError> {
  const parsed = z.object({ transactionId: TxId, answer: Answer }).safeParse({ transactionId, answer });
  if (!parsed.success) return { ok: false, error: "bad input" };
  try {
    const c = await collections();
    const tx = await c.transactions.findOne({ id: parsed.data.transactionId });
    const emp = tx ? await c.employees.findOne({ id: tx.employeeId }) : null;
    if (!tx || !emp) return { ok: false, error: "charge not found" };
    const result = await handleReply(emp.phone, parsed.data.answer === "work" ? "Y" : "N", {
      channel: "web",
      transactionId: tx.id,
    });
    revalidatePath("/");
    return { ok: true, result };
  } catch (e) {
    return fail(e);
  }
}

/** Wipe everything and reseed. */
export async function resetDemo(): Promise<{ ok: true; transactions: number } | ActionError> {
  try {
    const r = await seedDatabase(await getDb());
    revalidatePath("/");
    return { ok: true, transactions: r.transactions };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Sets up today's calendar + email receipts for the scripted day and returns the 20 charges.
 * The browser then posts them to /api/charge one by one so the feed fills up live.
 */
export async function prepareSimulation(): Promise<{ ok: true; charges: SimCharge[] } | ActionError> {
  try {
    const sim = buildSimulation();
    const c = await collections();
    await c.calendar.deleteMany({ id: { $in: sim.events.map((e) => e.id) } });
    await c.calendar.insertMany(sim.events.map((e) => ({ ...e })));
    const subjects = sim.receipts.map((r) => r.subject ?? "");
    await c.receipts.deleteMany({ subject: { $in: subjects } });
    if (sim.receipts.length) await c.receipts.insertMany(sim.receipts.map((r) => ({ ...r })));
    return { ok: true, charges: sim.charges };
  } catch (e) {
    return fail(e);
  }
}
