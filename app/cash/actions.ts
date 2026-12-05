"use server";

// Cash receipts from the web: read the photo, check every line against the company policy, send it to a manager.
// The money rule is the same as the phone app's (lib/mobile/expense.ts): cash always waits for a manager,
// and the policy engine decides how much of it is covered.
import { z } from "zod";
import { deps } from "@/lib/payout/deps";
import { scanReceipt, submitExpense, ExpenseInput } from "@/lib/mobile/expense";
import { getSample } from "@/lib/policy/receipt-sample";
import type { Excluded, LineItem, PolicyResult } from "@/lib/policy/types";

const MAX_BYTES = 8 * 1024 * 1024;
const round2 = (n: number) => Math.round(n * 100) / 100;

export type Draft = {
  scanId: string | null;
  source: "gemini" | "mock" | "sample";
  merchant: string;
  items: { name: string; price: number }[];
  tax: number;
  tip: number;
  total: number | null;
  note?: string;
};

export type Check = {
  total: number;
  approved: number;
  status: PolicyResult["status"];
  message: string;
  excluded: Excluded[];
  flags: string[];
  category: string | null;
};

const Who = z.string().min(1).max(64);

const toDraft = (r: { merchant: string; items: LineItem[]; tax: number | null; tip: number | null; total: number | null }) => ({
  merchant: r.merchant === "Unknown merchant" ? "" : r.merchant,
  items: r.items.map((i) => ({ name: i.quantity > 1 ? `${i.quantity}× ${i.name}` : i.name, price: round2(i.price) })),
  tax: round2(r.tax ?? 0),
  tip: round2(r.tip ?? 0),
  total: r.total,
});

export async function readReceipt(form: FormData): Promise<Draft | { error: string }> {
  const emp = Who.safeParse(form.get("employeeId"));
  const file = form.get("file");
  if (!emp.success) return { error: "Pick who paid first." };
  if (!(file instanceof File) || file.size === 0) return { error: "No photo came through. Try again." };
  if (file.size > MAX_BYTES) return { error: "That photo is over 8 MB. Try a smaller one." };
  if (!/^image\//.test(file.type)) return { error: "Use a photo (JPG, PNG or HEIC)." };
  try {
    const read = await scanReceipt(emp.data, Buffer.from(await file.arrayBuffer()), file.type);
    if (!read.ok) return { error: `Couldn't read that receipt: ${read.error}. Enter the lines by hand instead.` };
    if (read.source !== "gemini") {
      return { scanId: null, source: "mock", ...toDraft(read.receipt), note: "Receipt reading isn't switched on here, so these are example lines. Edit them to match your receipt." };
    }
    return { scanId: read.scanId, source: "gemini", ...toDraft(read.receipt) };
  } catch (e) {
    console.error("[cash] read failed", e);
    return { error: "Couldn't read that receipt. Enter the lines by hand instead." };
  }
}

export async function sampleReceipt(): Promise<Draft> {
  const s = getSample("dinner");
  return { scanId: null, source: "sample", ...toDraft(s.receipt) };
}

const CheckInput = z.object({
  employeeId: Who,
  merchant: z.string().trim().max(200),
  category: ExpenseInput.shape.category,
  items: z.array(z.object({ name: z.string().trim().min(1).max(200), price: z.number().positive().max(10_000) })).max(100),
  tax: z.number().min(0).max(10_000),
  tip: z.number().min(0).max(10_000),
});
export type CheckInput = z.infer<typeof CheckInput>;

/** Live preview: what the policy would cover, line by line. Writes nothing. */
export async function checkReceipt(raw: CheckInput): Promise<Check | { error: string }> {
  const parsed = CheckInput.safeParse(raw);
  if (!parsed.success) return { error: "Fill in each line's name and price." };
  const b = parsed.data;
  const total = round2(b.items.reduce((s, i) => s + i.price, 0) + b.tax + b.tip);
  if (!b.items.length) return { total, approved: 0, status: "rejected", message: "Add at least one line.", excluded: [], flags: [], category: null };
  try {
    const r = await deps.checkPolicy(
      { employeeId: b.employeeId, amount: total, merchant: b.merchant || "Cash purchase", category: b.category, timestamp: deps.now().toISOString() },
      b.items.map((i) => ({ name: i.name, quantity: 1, price: i.price })),
    );
    return {
      total,
      approved: round2(Math.max(0, Math.min(r.approvedAmount, total))),
      status: r.status,
      message: r.message,
      excluded: r.excluded,
      flags: (r.flags ?? []).filter((f) => !/receipt/i.test(f)),
      category: r.category,
    };
  } catch (e) {
    console.error("[cash] check failed", e);
    return { error: "Couldn't check the policy right now." };
  }
}

export async function sendReceipt(raw: CheckInput & { requestId: string; scanId: string | null }) {
  const parsed = CheckInput.extend({ requestId: z.string().min(8).max(80), scanId: z.string().max(80).nullable() }).safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: "Fill in each line's name and price." };
  const b = parsed.data;
  if (!b.items.length) return { ok: false as const, error: "Add at least one line." };
  try {
    return await submitExpense({
      requestId: b.requestId,
      employeeId: b.employeeId,
      scanId: b.scanId ?? undefined,
      merchant: b.merchant || "Cash purchase",
      category: b.category,
      items: b.items.map((i) => ({ name: i.name, quantity: 1, price: i.price })),
      tax: b.tax,
      tip: b.tip,
    });
  } catch (e) {
    console.error("[cash] submit failed", e);
    return { ok: false as const, error: "Couldn't send it. Try again." };
  }
}
