"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { collections, getDb } from "@/lib/db";
import { seedDatabase } from "@/lib/seed";
import { buildSimulation, type SimCharge } from "@/lib/simulate";
import { approvePayout, rejectPayout, type ApprovalResult } from "@/lib/payout/approve";
import { handleReply, type ReplyResult } from "@/lib/notify/reply";
import type { MerchantSourceCard } from "@/lib/scoring/cards";
import { getClientGraphData, getMerchantCard, getScoreBreakdown, type ClientGraphData } from "@/lib/scoring/dashboard";
import type { ScoreBreakdown } from "@/lib/scoring";
import { attestationLabel, openForEmployee } from "@/lib/sponsors/oasis";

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

export type ChargeExplanation =
  | { ok: true; breakdown: ScoreBreakdown; card: MerchantSourceCard | null }
  | ActionError;

/** Per-signal bars (agent B's scorer) + merchant source card (You.com / Atlas vector) for one charge. */
export async function explainCharge(transactionId: string): Promise<ChargeExplanation> {
  const id = TxId.safeParse(transactionId);
  if (!id.success) return { ok: false, error: "bad transaction id" };
  try {
    const c = await collections();
    const tx = await c.transactions.findOne({ id: id.data }, { projection: { _id: 0 } });
    if (!tx) return { ok: false, error: "charge not found" };
    const [breakdown, card] = await Promise.all([
      getScoreBreakdown(tx),
      getMerchantCard(tx).catch((e: unknown) => {
        console.warn("[explain] merchant card skipped:", (e as Error).message);
        return null;
      }),
    ]);
    return { ok: true, breakdown, card };
  } catch (e) {
    return fail(e);
  }
}

/** Employee <-> client <-> merchant graph (agent B, Cognee). Cached 60s server-side. */
export async function loadClientGraph(): Promise<{ ok: true; data: ClientGraphData } | ActionError> {
  try {
    return { ok: true, data: await getClientGraphData({ days: 60 }) };
  } catch (e) {
    return fail(e);
  }
}

export type OpenedPrivate = { ok: true; merchant: string; category: string; reason: string; sealedBy: string; commitment: string } | ActionError;

/**
 * Employee view only: decrypt one of *your* Oasis-sealed personal charges. In production this runs
 * in the employee's own session (the enclave checks their identity); company views never call it.
 */
export async function openPrivateCharge(transactionId: string): Promise<OpenedPrivate> {
  const id = TxId.safeParse(transactionId);
  if (!id.success) return { ok: false, error: "bad transaction id" };
  try {
    const c = await collections();
    const d = await c.decisions.findOne({ transactionId: id.data, private: true });
    if (!d?.sealed) return { ok: false, error: "not a sealed charge" };
    const details = await openForEmployee(d.employeeId, d.sealed);
    return {
      ok: true,
      merchant: details.merchant,
      category: details.category,
      reason: details.reason,
      sealedBy: attestationLabel(d.sealed.attestation),
      commitment: d.sealed.commitment.slice(0, 12),
    };
  } catch (e) {
    return fail(e);
  }
}
