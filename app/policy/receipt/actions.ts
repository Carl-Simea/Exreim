"use server";

import { z } from "zod";
import { evaluate } from "@/lib/policy/engine";
import { parseReceipt, type Receipt } from "@/lib/policy/receipt";
import { getSample, isSampleName, type SampleName } from "@/lib/policy/receipt-sample";
import { getActivePolicy } from "@/lib/policy/store";
import { recordDecision } from "@/lib/policy/timemachine";
import type { PolicyContext, PolicyResult, PolicyTx } from "@/lib/policy/types";
import { storeReceipt, type StoredReceipt } from "@/lib/sponsors/archil";

const MAX_BYTES = 8 * 1024 * 1024;
const Upload = z.object({
  file: z
    .instanceof(File)
    .refine((f) => f.size > 0 && f.size <= MAX_BYTES, "Photo must be under 8 MB")
    .refine((f) => /^image\/(jpeg|png|webp|heic|heif)$/.test(f.type), "Use a JPG, PNG, WebP or HEIC photo"),
});

export type ScanResult = {
  source: "gemini" | "sample";
  /** which built-in sample this is, when source is "sample" */
  sample?: SampleName;
  receipt: Receipt;
  result: PolicyResult;
  storage: StoredReceipt | null;
  decisionId: string | null;
  warnings: string[];
  ms: number;
  note?: string;
};

/** Code decides the money: vision only supplied the lines. */
function decide(receipt: Receipt, rules: Awaited<ReturnType<typeof getActivePolicy>>["rules"], category = "") {
  const amount = receipt.total ?? receipt.items.reduce((s, i) => s + i.price, 0);
  const tx: PolicyTx = { amount, merchant: receipt.merchant, category };
  const ctx: PolicyContext = { hasReceipt: true };
  return { tx, ctx, result: evaluate(tx, receipt.items, rules, ctx) };
}

export async function scanSample(name: SampleName = "cvs"): Promise<ScanResult> {
  const t = Date.now();
  const sample = getSample(isSampleName(name) ? name : "cvs");
  const policy = await getActivePolicy();
  const { result } = decide(sample.receipt, policy.rules, sample.category);
  return { source: "sample", sample: sample.name, receipt: sample.receipt, result, storage: null, decisionId: null, warnings: [], ms: Date.now() - t };
}

export async function scanReceipt(form: FormData): Promise<ScanResult | { error: string }> {
  const t = Date.now();
  const parsed = Upload.safeParse({ file: form.get("file") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid upload" };
  const { file } = parsed.data;
  const bytes = new Uint8Array(await file.arrayBuffer());

  const [policy, storage, read] = await Promise.all([getActivePolicy(), storeReceipt(bytes, file.type), parseReceipt(bytes, file.type)]);
  if (!read.ok) return { error: `Couldn't read that receipt: ${read.error}` };

  if (read.source === "mock") {
    const sample = await scanSample();
    return { ...sample, storage, note: "GEMINI_API_KEY isn't set, so your photo was stored but not read. Showing the sample receipt instead." };
  }

  const { tx, ctx, result } = decide(read.receipt, policy.rules);
  const boxed = read.receipt.items.filter((i) => i.box).length;
  const warnings = [...(read.warnings ?? [])];
  if (boxed < read.receipt.items.length) warnings.push(`${read.receipt.items.length - boxed} line(s) came back without a location, so they aren't outlined.`);
  const decision = await recordDecision({
    tx,
    items: read.receipt.items,
    rules: policy.rules,
    ctx,
    result,
    origin: "demo",
    receipt: { key: storage.key, provider: storage.provider },
    policy: { text: policy.text, source: policy.source, updatedAt: policy.updatedAt },
  });
  console.info(`[receipt] ${read.receipt.merchant}: ${read.receipt.items.length} lines (${boxed} boxed), ${result.status} ${result.approvedAmount}/${tx.amount}`);
  return { source: "gemini", receipt: read.receipt, result, storage, decisionId: decision?.id ?? null, warnings, ms: Date.now() - t };
}
