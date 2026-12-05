import { z } from "zod";
import { SPEC_WEIGHTS } from "./signals";
import tuned from "./tuned.json";
import type { ScoringConfig } from "./types";

// Untuned phase 1 values, kept so the eval can show before/after.
export const SPEC_CONFIG: ScoringConfig = {
  weights: { ...SPEC_WEIGHTS },
  workThreshold: 0.8,
  unsureThreshold: 0.4,
  unconfirmedTripValue: 0.3,
  neutralFeedback: 0.5,
  learnAfter: 3,
  halfLifeDays: 60,
};

const unit = z.number().min(0).max(1);
const ConfigSchema = z.object({
  weights: z.object({
    calendar: unit,
    trip: unit,
    office: unit,
    merchantType: unit,
    feedback: unit,
    receipt: unit,
    shipping: unit.default(0),
    recurring: unit.default(0),
    role: unit.default(0),
  }),
  workThreshold: unit,
  unsureThreshold: unit,
  unconfirmedTripValue: unit,
  neutralFeedback: unit,
  learnAfter: z.number().int().min(1),
  halfLifeDays: z.number().positive(),
});

// Tuned by scripts/eval/tune.ts --write (3-fold CV, see docs/agent-b.md). Falls back to spec if the file is bad.
const parsed = ConfigSchema.safeParse(tuned);
export const DEFAULT_CONFIG: ScoringConfig = parsed.success ? parsed.data : SPEC_CONFIG;
