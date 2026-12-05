import { SPEC_WEIGHTS } from "./signals";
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

// Tuned by scripts/eval/tune.ts. See docs/agent-b.md.
export const DEFAULT_CONFIG: ScoringConfig = { ...SPEC_CONFIG, weights: { ...SPEC_CONFIG.weights } };
