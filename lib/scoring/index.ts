import { DEFAULT_CONFIG } from "./config";
import { getMemory, toFeedback } from "./memory";
import { resolveMerchant, resolveMerchantSync } from "./merchant";
import { allSignals } from "./signals";
import { giftGuard, hasDirectEvidence, personalBasket } from "./signals2";
import { tagBillable } from "./clients";
import { inferTrips } from "./trips";
import type {
  BreakdownBar,
  MerchantInfo,
  ScoreResult,
  ScoringConfig,
  ScoringContext,
  SignalKey,
  SignalResult,
  Tier,
  Transaction,
} from "./types";

export * from "./types";
export { DEFAULT_CONFIG, SPEC_CONFIG } from "./config";
export { resolveMerchant, resolveMerchantSync, cleanDescriptor } from "./merchant";
export { inferTrips } from "./trips";
export { extractClient, tagBillable, type BillableTag } from "./clients";
export { toRebillTag, writeBillableTag, type RebillTag } from "./billing";
export { recordFeedback, getMemory, feedbackStats } from "./memory";

// kept for phase 1 callers
export const WEIGHTS = DEFAULT_CONFIG.weights;
export const WORK_THRESHOLD = DEFAULT_CONFIG.workThreshold;
export const UNSURE_THRESHOLD = DEFAULT_CONFIG.unsureThreshold;

export function tierFor(score: number, cfg: ScoringConfig = DEFAULT_CONFIG): Tier {
  if (score >= cfg.workThreshold) return "work";
  if (score >= cfg.unsureThreshold) return "unsure";
  return "personal";
}

export const SIGNAL_LABELS: Record<SignalKey, string> = {
  calendar: "Calendar match",
  trip: "Work trip",
  office: "Near office, work hours",
  merchantType: "Merchant type",
  feedback: "Your past answers",
  receipt: "Email receipt",
  shipping: "Ship-to address",
  recurring: "Repeat purchase",
  role: "Your role",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One human sentence: strongest evidence first, plus the main thing pulling the other way.
 * e.g. "Matched 'Acme client dinner' on your calendar, 0.3 mi from the restaurant, and the $86.40 receipt is in your email."
 */
export function explainScore(tx: Transaction, tier: Tier, breakdown: SignalResult[], m: MerchantInfo, learned?: "work" | "personal"): string {
  const withDetail = breakdown.filter((s) => s.detail);
  const pro = withDetail.filter((s) => s.value >= 0.5).sort((a, b) => b.value * b.weight - a.value * a.weight);
  const con = withDetail.filter((s) => s.value < 0.5).sort((a, b) => b.weight - a.weight);
  const fb = breakdown.find((s) => s.key === "feedback");
  const amt = `$${tx.amount.toFixed(2)} at ${m.name}`;

  if (learned === "work" && fb?.detail) {
    const extra = pro.find((s) => s.key !== "feedback");
    return `${cap(fb.detail)}, so ${amt} goes straight through${extra ? ` (${extra.detail})` : ""}.`;
  }
  if (learned === "personal" && fb?.detail) return `${cap(fb.detail)}, so ${amt} is treated as personal.`;

  if (tier === "work") {
    const [a, b] = pro;
    if (!a) return `${amt} matches your usual work spending.`;
    return `${cap(a.detail!)}${b ? `, and ${b.detail}` : ""}.`;
  }
  if (tier === "personal") {
    const reasons = con.slice(0, 2).map((s) => s.detail!);
    if (pro[0]) return `${cap(pro[0].detail!)}, but ${reasons[0] ?? "nothing else points to work"}, so ${amt} looks personal.`;
    if (!reasons.length) return `No work signals for ${amt}.`;
    return `No work signals for ${amt}: ${reasons.join(", and ")}.`;
  }
  const a = pro[0];
  const c = con[0];
  if (a && c) return `${cap(a.detail!)}, but ${c.detail}. Was ${amt} for work?`;
  if (a) return `${cap(a.detail!)}, but nothing else confirms it. Was ${amt} for work?`;
  return `Not enough to go on for ${amt}${c ? `: ${c.detail}` : ""}. Was this for work?`;
}

export function toBars(breakdown: SignalResult[]): BreakdownBar[] {
  return breakdown.map((s) => ({
    key: s.key,
    label: SIGNAL_LABELS[s.key],
    weight: s.weight,
    value: Math.round(s.value * 100) / 100,
    contribution: Math.round(s.value * s.weight * 1000) / 1000,
    note: s.applicable === false ? "not counted (away from the office)" : s.detail ?? s.note,
    applicable: s.applicable !== false,
  }));
}

export type ScoreOptions = { config?: ScoringConfig; merchant?: MerchantInfo };

/**
 * Sync scorer. Uses only the lookup table / card category for the merchant
 * (scoreTransactionAsync adds the search fallback + stored feedback memory).
 */
export function scoreTransaction(tx: Transaction, context: ScoringContext, opts: ScoreOptions = {}): ScoreResult {
  const cfg = opts.config ?? DEFAULT_CONFIG;
  const m = opts.merchant ?? resolveMerchantSync(tx.merchant, tx.category);
  const ctx: ScoringContext = { ...context, charges: (context.charges ?? []).filter((c) => c.id !== tx.id) };
  const trips = [...(ctx.trips ?? []).map((t, i) => ({ ...t, id: t.id ?? `trip-${i}` })), ...inferTrips(ctx)];
  const breakdown = allSignals(tx, ctx, m, cfg, trips);

  // weighted average over the signals that apply (office drops out while traveling)
  const live = breakdown.filter((s) => s.applicable !== false);
  const totalW = live.reduce((sum, s) => sum + s.weight, 0) || 1;
  let score = live.reduce((sum, s) => sum + s.value * s.weight, 0) / totalW;
  const learned = breakdown.find((s) => s.key === "feedback")?.learned;
  // learning override: N consistent answers for this employee + merchant decide the tier
  if (learned === "work") score = Math.max(score, cfg.workThreshold);
  if (learned === "personal") score = Math.min(score, cfg.unsureThreshold - 0.01);
  score = Math.round(Math.min(1, score) * 1000) / 1000;

  let tier = tierFor(score, cfg);
  // gift guard: souvenirs on a trip look like work by time/place alone; a person confirms those
  const guard = tier === "work" && learned !== "work" ? giftGuard(m, breakdown) : null;
  if (guard) {
    score = Math.min(score, Math.round((cfg.workThreshold - 0.001) * 1000) / 1000);
    tier = "unsure";
  }
  // evidence guard: "hotels are usually work" alone never pays out
  const priorOnly = !guard && tier === "work" && (!hasDirectEvidence(breakdown, learned) || personalBasket(breakdown));
  if (priorOnly) {
    score = Math.min(score, Math.round((cfg.workThreshold - 0.001) * 1000) / 1000);
    tier = "unsure";
  }
  const reason = guard
    ? `$${tx.amount.toFixed(2)} at ${m.name} looks like a gift or souvenir ${guard}, so it needs a quick yes or no before it's paid.`
    : priorOnly
      ? `${explainScore(tx, "work", breakdown, m, learned).replace(/\.$/, "")}, but nothing on your calendar or trips ties this $${tx.amount.toFixed(2)} to work yet, so it needs a quick yes or no.`
      : explainScore(tx, tier, breakdown, m, learned);
  const history = ctx.billingHistory?.filter((h) => h.merchant === m.name);
  const billable = tier === "personal" ? undefined : tagBillable(tx, ctx, breakdown, trips, tier, history) ?? undefined;
  return {
    score,
    tier,
    signals: breakdown.filter((s) => s.note && s.value > 0).map((s) => s.note as string),
    reason,
    explanation: reason,
    merchant: m,
    breakdown,
    bars: toBars(breakdown),
    learned,
    guard: guard ?? undefined,
    billable,
  };
}

/**
 * Async scorer: You.com merchant fallback + this employee's stored Y/N history (Cognee / Mongo),
 * merged with whatever feedback the caller already put in context.
 */
export async function scoreTransactionAsync(tx: Transaction, context: ScoringContext, opts: ScoreOptions = {}): Promise<ScoreResult> {
  const [merchant, stored] = await Promise.all([
    opts.merchant ? Promise.resolve(opts.merchant) : resolveMerchant(tx.merchant, tx.category),
    getMemory()
      .history(tx.employeeId)
      .catch(() => []),
  ]);
  const feedback = [...(context.feedback ?? []), ...toFeedback(stored)];
  return scoreTransaction(tx, { ...context, feedback }, { ...opts, merchant });
}

export type ScoreBreakdown = {
  score: number;
  tier: Tier;
  explanation: string;
  merchant: string;
  bars: BreakdownBar[];
};

/**
 * For the dashboard's per-signal bars.
 * getScoreBreakdown(tx)          -> loads the employee's context from Mongo (agent A's collections)
 * getScoreBreakdown(tx, context) -> uses the context you pass
 */
export async function getScoreBreakdown(tx: Transaction, context?: ScoringContext): Promise<ScoreBreakdown> {
  let ctx = context;
  if (!ctx) {
    const { loadContext } = await import("./context");
    ctx = await loadContext(tx.employeeId);
  }
  const r = await scoreTransactionAsync(tx, ctx);
  return { score: r.score, tier: r.tier, explanation: r.explanation, merchant: r.merchant.name, bars: r.bars };
}

