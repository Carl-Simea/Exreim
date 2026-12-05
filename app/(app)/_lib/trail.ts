"use server";

// Read-only: everything the detail drawer shows for one transaction.
import { z } from "zod";
import { collections, type SmsLog } from "@/lib/db";
import type { LedgerRow } from "@/lib/payout/ledger";
import type { ScoreBreakdown } from "@/lib/scoring";
import type { MerchantSourceCard } from "@/lib/scoring/cards";
import { getMerchantCard, getScoreBreakdown } from "@/lib/scoring/dashboard";
import type { Decision, Feedback, Transaction } from "@/lib/types";
import { getLedgerRow, getLineItems, type LineItem } from "./data";

export type Trail = {
  tx: Transaction;
  employee: { name: string; phone: string; office: string } | null;
  decision: Omit<Decision, "sealed"> | null;
  breakdown: ScoreBreakdown | null;
  merchant: MerchantSourceCard | null;
  items: LineItem[];
  ledger: LedgerRow | null;
  texts: SmsLog[];
  feedback: Feedback | null;
};

export async function loadTrail(id: string): Promise<{ ok: true; trail: Trail } | { ok: false; error: string }> {
  const parsed = z.string().min(1).max(100).safeParse(id);
  if (!parsed.success) return { ok: false, error: "Invalid transaction" };
  try {
    const c = await collections();
    const tx = await c.transactions.findOne({ id: parsed.data }, { projection: { _id: 0 } });
    if (!tx) return { ok: false, error: "Transaction not found" };
    const [emp, decision, items, ledger, feedback] = await Promise.all([
      c.employees.findOne({ id: tx.employeeId }, { projection: { _id: 0 } }),
      c.decisions.findOne({ transactionId: tx.id }, { projection: { _id: 0, sealed: 0 } }),
      getLineItems(tx.id),
      getLedgerRow(tx.id),
      c.feedback.findOne({ transactionId: tx.id }, { projection: { _id: 0 } }),
    ]);
    const t0 = new Date(tx.timestamp).getTime();
    const texts = emp
      ? (await c.messages.find({ to: emp.phone }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(30).toArray()).filter((m) => {
          const t = new Date(m.createdAt).getTime();
          return t >= t0 - 60_000 && t <= t0 + 2 * 86_400_000 && (m.body.includes(tx.merchant) || m.body.includes(tx.amount.toFixed(2)));
        })
      : [];
    const isPrivate = Boolean(decision?.private);
    const [breakdown, merchant] = isPrivate
      ? [null, null]
      : await Promise.all([getScoreBreakdown(tx).catch(() => null), getMerchantCard(tx).catch(() => null)]);
    return {
      ok: true,
      trail: {
        tx,
        employee: emp ? { name: emp.name, phone: emp.phone, office: emp.office.city } : null,
        decision,
        breakdown,
        merchant,
        items,
        ledger,
        texts: texts.reverse(),
        feedback,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load transaction" };
  }
}
