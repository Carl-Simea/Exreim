// charge -> merchant lookup -> rule score -> (Gemini why, unsure only) -> ScoreResult
import { calendarEvents, charges, company, employees, trips } from "../data/seed";
import { explainUnsure } from "./explain";
import { lookupMerchant } from "./merchant";
import { scoreCharge, type ScoreContext } from "./score";
import { distanceKm } from "./time";
import type { Category, Charge, ScoreResult } from "./types";

export function contextFor(employeeId: string): ScoreContext {
  return {
    company,
    events: calendarEvents.filter((e) => e.employeeId === employeeId),
    trips: trips.filter((t) => t.employeeId === employeeId),
    history: charges.filter((c) => c.employeeId === employeeId),
  };
}

export const employeeExists = (id: string) => employees.some((e) => e.id === id);

/** Best guess at the charge's city: a work-trip city it's near, else the office city if nearby. */
function cityFor(charge: Charge, ctx: ScoreContext): string | undefined {
  const trip = ctx.trips.find((t) => distanceKm(charge.lat, charge.lng, t.lat, t.lng) <= 50);
  if (trip) return trip.city;
  const { office } = ctx.company;
  if (distanceKm(charge.lat, charge.lng, office.lat, office.lng) <= 50) return office.city;
  return undefined;
}

export interface ScoreOptions {
  explain?: boolean; // default true: Gemini "why" for unsure charges
  ctx?: ScoreContext; // default: the local fake data (data/seed.ts)
  feedCategory?: Category; // category the card feed supplied, if any
}

export async function scoreAndExplain(charge: Charge, opts: ScoreOptions = {}): Promise<ScoreResult> {
  const ctx = opts.ctx ?? contextFor(charge.employeeId);
  const merchant = await lookupMerchant(charge.merchantRaw, cityFor(charge, ctx), opts.feedCategory);
  const s = scoreCharge(charge, merchant, ctx);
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
