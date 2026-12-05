"use server";

import { z } from "zod";
import { compilePolicy, type CompileResult } from "@/lib/policy/compile";
import { DEFAULT_POLICY_TEXT } from "@/lib/policy/defaults";
import { saveActivePolicy, type StoredPolicy } from "@/lib/policy/store";
import { nimbleConfigured, refreshPerDiemRates } from "@/lib/sponsors/nimble";
import type { PerDiemView } from "./_components/RuleCards";

const PolicyText = z.string().max(4000);

export type PublishResult = StoredPolicy & { error?: string; ms: number };

/** Compile with Gemini (or the local parser) and make it the live policy. */
export async function publishPolicy(input: unknown): Promise<PublishResult> {
  const started = Date.now();
  const parsed = PolicyText.safeParse(input);
  if (!parsed.success) throw new Error("Policy text must be under 4,000 characters.");
  const text = parsed.data.trim() || DEFAULT_POLICY_TEXT;
  const { rules, source, warnings, error } = await compilePolicy(text);
  const saved = await saveActivePolicy({ text, rules, source, warnings });
  console.info(`[policy] published (${source}) in ${Date.now() - started}ms${error ? `, note: ${error}` : ""}`);
  return { ...saved, error, ms: Date.now() - started };
}

/** Compile without saving (backtest what-ifs). */
export async function previewPolicy(input: unknown): Promise<CompileResult & { ms: number }> {
  const started = Date.now();
  const parsed = PolicyText.safeParse(input);
  if (!parsed.success) throw new Error("Policy text must be under 4,000 characters.");
  const r = await compilePolicy(parsed.data.trim() || DEFAULT_POLICY_TEXT);
  return { ...r, ms: Date.now() - started };
}

/** Re-pull per diem rates through Nimble now. */
export async function refreshRates(): Promise<PerDiemView & { log: string[] }> {
  const r = await refreshPerDiemRates(true);
  return { rates: r.rates, source: r.source, fetchedAt: r.fetchedAt, live: nimbleConfigured(), log: r.log };
}
