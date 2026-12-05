import { z } from "zod";

/**
 * Shared policy types. Everything the policy engine reads or writes is
 * validated against these schemas, so Gemini output that drifts gets caught.
 */

export const LimitType = z.enum(["per_day", "per_transaction", "per_night"]);
export type LimitType = z.infer<typeof LimitType>;

export const CategoryRule = z.object({
  /** e.g. "meals", "lodging", "supplies" */
  name: z.string().min(1),
  /** lowercase words matched against merchant name / tx category to pick this rule */
  keywords: z.array(z.string()).default([]),
  /** dollar cap, or null for no cap */
  limit: z.number().nonnegative().nullable(),
  limitType: LimitType.default("per_transaction"),
});
export type CategoryRule = z.infer<typeof CategoryRule>;

export const Exclusion = z.object({
  /** human label used in reasons, e.g. "alcohol" */
  label: z.string().min(1),
  /** lowercase words matched against line item names, e.g. "beer", "wine" */
  keywords: z.array(z.string()).min(1),
});
export type Exclusion = z.infer<typeof Exclusion>;

export const PolicyRules = z.object({
  categories: z.array(CategoryRule),
  exclusions: z.array(Exclusion).default([]),
});
export type PolicyRules = z.infer<typeof PolicyRules>;

export const LineItem = z.object({
  name: z.string().min(1),
  quantity: z.number().positive().default(1),
  /** total price for this line (quantity already applied), in dollars */
  price: z.number(),
});
export type LineItem = z.infer<typeof LineItem>;

export type Transaction = {
  /** total charged, in dollars (tax/tip included) */
  amount: number;
  merchant: string;
  /** optional hint like "restaurant", "hotel", "pharmacy" */
  category?: string;
  /** dollars already approved today in the same policy category (for per_day caps) */
  spentTodayInCategory?: number;
  /** nights stayed, for per_night caps (defaults to 1) */
  nights?: number;
};

export type PolicyResult = {
  approvedAmount: number;
  excluded: { item: string; reason: string }[];
  /** which policy category the tx was matched to, or null if none */
  category: string | null;
};
