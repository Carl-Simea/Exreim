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
import { getActivePolicy } from "@/lib/policy/store";
import { getDecision, listDecisions, recordDecision, replayDecision, type DecisionIndex, type DecisionSnapshot, type ReplayReport } from "@/lib/policy/timemachine";
import { interestingIds, ledgerRow, runView, sandboxJob, type BacktestView } from "./run";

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

// ---------- decision time machine (Archil) ----------

const SnapshotInput = z.object({ txId: z.string().min(1).max(80), rules: PolicyRules, text: z.string().max(4000).optional() });

export type SnapshotReplay = { index: DecisionIndex; report: ReplayReport } | { error: string };

async function snapshotRow(txId: string, rules: PolicyRules, text?: string, source = "backtest"): Promise<DecisionIndex | null> {
  const [data, rates, prices] = await Promise.all([loadBacktestData(), getCachedPerDiemRates(), getCachedMarketPrices()]);
  const row = ledgerRow(data, rules, txId, rates.rates, prices);
  if (!row) return null;
  return recordDecision({
    tx: row.tx,
    items: row.items ?? null,
    rules,
    ctx: row.ctx,
    result: row.result,
    origin: "backtest",
    policy: { text: text ?? null, source, updatedAt: null },
    employeeName: data.employees[row.tx.employeeId]?.name ?? null,
  });
}

/** Snapshot a backtest decision to Archil, then replay it from the snapshot in the sandbox. */
export async function snapshotAndReplay(input: unknown): Promise<SnapshotReplay> {
  const { txId, rules, text } = SnapshotInput.parse(input);
  const index = await snapshotRow(txId, rules, text);
  if (!index) return { error: "Couldn't find that charge in the last 60 days." };
  const report = await replayDecision(index.id, (await getActivePolicy()).rules);
  if (!report) return { error: "Snapshot was stored but couldn't be read back." };
  return { index, report };
}

export async function replayStored(input: unknown): Promise<ReplayReport | { error: string }> {
  const id = z.string().regex(/^dec_[0-9a-f]{16}$/).parse(input);
  const report = await replayDecision(id, (await getActivePolicy()).rules);
  return report ?? { error: "Snapshot not found." };
}

export async function loadSnapshotAction(input: unknown): Promise<DecisionSnapshot | null> {
  const id = z.string().regex(/^dec_[0-9a-f]{16}$/).parse(input);
  return (await getDecision(id))?.snapshot ?? null;
}

/** Fill an empty time machine with one decision of each interesting kind from the backtest. */
export async function seedTimeMachine(): Promise<DecisionIndex[]> {
  const [policy, data, rates, prices] = await Promise.all([getActivePolicy(), loadBacktestData(), getCachedPerDiemRates(), getCachedMarketPrices()]);
  const ids = interestingIds(data, policy.rules, rates.rates, prices);
  for (const id of ids) await snapshotRow(id, policy.rules, policy.text, policy.source);
  return listDecisions(50);
}
