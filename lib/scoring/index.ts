import { allSignals } from "./signals";
import type { ScoreResult, ScoringContext, SignalResult, Tier, Transaction } from "./types";

export * from "./types";
export { WEIGHTS } from "./signals";

export const WORK_THRESHOLD = 0.8;
export const UNSURE_THRESHOLD = 0.4;

export function tierFor(score: number): Tier {
  if (score >= WORK_THRESHOLD) return "work";
  if (score >= UNSURE_THRESHOLD) return "unsure";
  return "personal";
}

export function templateReason(tx: Transaction, tier: Tier, breakdown: SignalResult[]): string {
  const pro = breakdown
    .filter((s) => s.note && s.value >= 0.5)
    .sort((a, b) => b.value * b.weight - a.value * a.weight)
    .map((s) => s.note as string);
  const con = breakdown.filter((s) => s.note && s.value < 0.5).map((s) => s.note as string);
  const amt = `$${tx.amount.toFixed(2)} at ${tx.merchant}`;

  if (tier === "work") {
    return `${amt} looks like work: ${pro.slice(0, 2).join(", ") || "strong overall match"}.`;
  }
  if (tier === "personal") {
    return `${amt} looks personal${con.length ? `: ${con[0]}` : ": no work signals matched"}.`;
  }
  const lean = pro.length ? pro[0] : "no strong work signal";
  return `Not sure about ${amt}: ${lean}${con.length ? `, but ${con[0]}` : ""}. Was this for work?`;
}

export function scoreTransaction(tx: Transaction, context: ScoringContext): ScoreResult {
  const breakdown = allSignals(tx, context);
  const raw = breakdown.reduce((sum, s) => sum + s.value * s.weight, 0);
  const score = Math.round(raw * 1000) / 1000;
  const tier = tierFor(score);
  const signals = breakdown.filter((s) => s.note).map((s) => s.note as string);
  return { score, tier, signals, reason: templateReason(tx, tier, breakdown), breakdown };
}
