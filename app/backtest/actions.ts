"use server";

import { z } from "zod";
import { compilePolicy } from "@/lib/policy/compile";
import { DEFAULT_POLICY_TEXT, DEFAULT_RULES } from "@/lib/policy/defaults";
import { lintPolicy, type PolicyWarning } from "@/lib/policy/lint";
import { compileLocally } from "@/lib/policy/local-compile";
import { PolicyRules } from "@/lib/policy/types";
import { runBacktestInSandbox } from "@/lib/sponsors/archil";
import { getCachedMarketPrices, getCachedPerDiemRates } from "@/lib/sponsors/nimble";
import { loadBacktestData } from "./data";
import { runView, sandboxJob, type BacktestView } from "./run";

const RerunInput = z.object({ text: z.string().max(4000), mode: z.enum(["fast", "gemini"]) });

export type RerunResult = {
  view: BacktestView;
  rules: PolicyRules;
  warnings: PolicyWarning[];
  source: "gemini" | "local" | "fallback";
  compileMs: number;
  error?: string;
};

/**
 * Recompile the policy text and rerun 60 days of charges against it. Nothing is saved.
 * "fast" uses the deterministic local parser (sub-100ms round trip, for live typing);
 * "gemini" compiles with the model.
 */
export async function rerunBacktest(input: unknown): Promise<RerunResult> {
  const { text, mode } = RerunInput.parse(input);
  const policyText = text.trim() || DEFAULT_POLICY_TEXT;
  const t = Date.now();
  let compiled: { rules: PolicyRules; warnings: PolicyWarning[]; source: RerunResult["source"]; error?: string };
  if (mode === "gemini") {
    compiled = await compilePolicy(policyText);
  } else {
    const local = compileLocally(policyText);
    const rules = local.matched > 0 && local.rules.categories.length ? local.rules : DEFAULT_RULES;
    compiled = { rules, warnings: lintPolicy(policyText, rules), source: rules === DEFAULT_RULES ? "fallback" : "local" };
  }
  const compileMs = Date.now() - t;
  const [data, rates, prices] = await Promise.all([loadBacktestData(), getCachedPerDiemRates(), getCachedMarketPrices()]);
  return { view: runView(data, compiled.rules, rates.rates, prices), ...compiled, compileMs };
}

export type VerifyResult = {
  provider: "archil" | "mock";
  match: boolean;
  paid: number;
  localPaid: number;
  ms: number;
  computeMs: number;
  runnerHash: string;
  log: string[];
};

/** Rerun the same backtest inside an Archil sandbox and check it matches what the page shows. */
export async function verifyInSandbox(input: unknown): Promise<VerifyResult> {
  const rules = PolicyRules.parse(input);
  const [data, rates, prices] = await Promise.all([loadBacktestData(), getCachedPerDiemRates(), getCachedMarketPrices()]);
  const local = runView(data, rules, rates.rates, prices).summary;
  const run = await runBacktestInSandbox(sandboxJob(data, rules, rates.rates, prices));
  const match = JSON.stringify(run.summary) === JSON.stringify(local);
  console.info(`[backtest] sandbox ${run.provider} ${match ? "matched" : "MISMATCH"} in ${run.ms}ms`);
  return {
    provider: run.provider,
    match,
    paid: run.summary.paid,
    localPaid: local.paid,
    ms: run.ms,
    computeMs: run.computeMs,
    runnerHash: run.runnerHash,
    log: run.log,
  };
}
