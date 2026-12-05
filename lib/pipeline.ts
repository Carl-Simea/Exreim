// charge -> merchant lookup -> rule score -> (Gemini why, unsure only) -> ScoreResult
import { calendarEvents, charges, company, employees, trips } from "../data/seed";
import { explainUnsure } from "./explain";
import { lookupMerchant } from "./merchant";
import { scoreCharge, type ScoreContext } from "./score";
import type { Charge, ScoreResult } from "./types";

export function contextFor(employeeId: string): ScoreContext {
  return {
    company,
    events: calendarEvents.filter((e) => e.employeeId === employeeId),
    trips: trips.filter((t) => t.employeeId === employeeId),
    history: charges.filter((c) => c.employeeId === employeeId),
  };
}

export const employeeExists = (id: string) => employees.some((e) => e.id === id);

export async function scoreAndExplain(charge: Charge, opts: { explain?: boolean } = {}): Promise<ScoreResult> {
  const merchant = await lookupMerchant(charge.merchantRaw);
  const s = scoreCharge(charge, merchant, contextFor(charge.employeeId));
  const explanation =
    s.bucket === "unsure" && opts.explain !== false ? await explainUnsure(charge, merchant, s) : undefined;

  return {
    chargeId: charge.id,
    employeeId: charge.employeeId,
    merchant,
    source: merchant.source,
    amount: charge.amount,
    timestamp: charge.timestamp,
    score: s.score,
    bucket: s.bucket,
    reasons: s.reasons,
    ...(explanation ? { explanation } : {}),
    scoredAt: new Date().toISOString(),
  };
}
