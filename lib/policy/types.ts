import { z } from "zod";

/**
 * Policy rule schema (v2). Every field has a default, so older/partial rule
 * docs (and slightly-off Gemini output) still parse.
 */

export const LimitType = z.enum(["per_day", "per_transaction", "per_night"]);
export type LimitType = z.infer<typeof LimitType>;

export const CategoryRule = z.object({
  /** e.g. "meals", "lodging", "supplies", "transport" */
  name: z.string().min(1),
  /** lowercase words matched against merchant name + card category ("restaurant", "office supplies", "uber") */
  keywords: z.array(z.string()).default([]),
  /** dollar cap, or null for no cap */
  limit: z.number().nonnegative().nullable().default(null),
  limitType: LimitType.default("per_transaction"),
  /** "meals" / "lodging" categories get the city per diem instead of `limit` while travelling */
  perDiem: z.enum(["meals", "lodging"]).nullable().default(null),
  /** hotels and flights get a live market-price fairness check (Nimble) */
  market: z.enum(["hotel", "flight"]).nullable().default(null),
});
export type CategoryRule = z.infer<typeof CategoryRule>;

/** A list of keywords that knocks line items (or whole merchants) out. */
export const ItemRule = z.object({
  /** human label used in reasons, e.g. "alcohol", "gift cards", "personal care" */
  label: z.string().min(1),
  /** lowercase words matched against line items (and merchant names, for banned items) */
  keywords: z.array(z.string()).min(1),
});
export type ItemRule = z.infer<typeof ItemRule>;

export const WeekendRule = z.enum(["allow", "flag", "reject"]);
export type WeekendRule = z.infer<typeof WeekendRule>;

export const PolicyRules = z.object({
  categories: z.array(CategoryRule).default([]),
  /** never reimbursed (alcohol, tobacco, gift cards). `exclusions` kept as the v1 name. */
  exclusions: z.array(ItemRule).default([]),
  /** personal items stripped out of mixed receipts (shampoo, snacks...) */
  personalItems: z.array(ItemRule).default([]),
  /** max reimbursed per employee per day across all categories */
  dailyTotal: z.number().nonnegative().nullable().default(null),
  /** max reimbursed per trip (consecutive days away from the home city) */
  tripTotal: z.number().nonnegative().nullable().default(null),
  /** use the GSA-style city table for meals/lodging while travelling */
  perDiem: z.boolean().default(false),
  /** what to do with Saturday/Sunday charges */
  weekend: WeekendRule.default("allow"),
  /** weekend rule is waived while on a trip */
  weekendOkOnTrips: z.boolean().default(true),
  /** charges above this need an itemized receipt before paying */
  receiptRequiredOver: z.number().nonnegative().nullable().default(null),
  /** charges that match no category */
  uncategorized: z.enum(["reject", "flag", "allow"]).default("reject"),
  /** hold hotels/flights priced more than this % above the market rate (null = off) */
  marketCheckPct: z.number().nonnegative().nullable().default(null),
});
export type PolicyRules = z.infer<typeof PolicyRules>;

/** where a line sits on the receipt image: [ymin, xmin, ymax, xmax], each 0-1000 (Gemini's box_2d convention) */
export const Box = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([y0, x0, y1, x1]) => [y0, x0, y1, x1].every((n) => n >= 0 && n <= 1000) && y1 > y0 && x1 > x0, "box must be [ymin, xmin, ymax, xmax] within 0-1000");
export type Box = z.infer<typeof Box>;

export const LineItem = z.object({
  name: z.string().min(1),
  quantity: z.number().positive().default(1),
  /** total price for this line (quantity already applied), in dollars */
  price: z.number(),
  /** optional tag from receipt vision; beats keyword guesses */
  purpose: z.enum(["work", "personal", "unclear"]).optional(),
  /** bounding box of this line on the receipt image, from vision */
  box: Box.optional(),
});
export type LineItem = z.infer<typeof LineItem>;

/** Anything with these fields works, including lib/types Transaction. */
export type PolicyTx = {
  id?: string;
  employeeId?: string;
  /** total charged, in dollars (tax/tip included) */
  amount: number;
  merchant: string;
  /** card category hint like "restaurant", "hotel", "office_supplies" */
  category?: string;
  /** ISO time; used for weekend + daily rules */
  timestamp?: string;
  lat?: number;
  lng?: number;
  /** nights stayed, for per_night caps (else inferred from the trip, else 1) */
  nights?: number;
  /** v1 field: dollars already approved today in this category */
  spentTodayInCategory?: number;
};
/** v1 name */
export type Transaction = PolicyTx;

export type CityKey = "nyc" | "chicago" | "sf" | "la";

/** A city's per diem. `source` says where the numbers came from (shown in the UI). */
export type PerDiemRate = { lodging: number; meals: number; source: "nimble" | "table"; fetchedAt?: string };
export type PerDiemRates = Partial<Record<CityKey, PerDiemRate>>;

/** Running state the engine needs beyond the charge itself. All optional. */
export type PolicyContext = {
  /** IANA tz for weekend/day math. Default America/New_York */
  timezone?: string;
  /** employee's home city; charges elsewhere are travel */
  homeCity?: CityKey | null;
  /** where the charge happened (else derived from lat/lng) */
  city?: CityKey | null;
  onTrip?: boolean;
  /** GSA: first and last travel day get 75% of meals per diem */
  tripDay?: "first" | "middle" | "last" | "single";
  tripNights?: number;
  /** the city the trip is to (airport charges back home still count toward it) */
  tripCity?: CityKey | null;
  /** already approved today, all categories */
  spentToday?: number;
  /** already approved today, by category name */
  spentTodayByCategory?: Record<string, number>;
  /** already approved on this trip */
  tripSpent?: number;
  /** a receipt has been attached (even if items couldn't be read) */
  hasReceipt?: boolean;
  /** live per diem rates (Nimble) that override the hardcoded table */
  perDiemRates?: PerDiemRates;
  /** market price for this hotel night / flight (Nimble), for the fairness check */
  market?: MarketPrice | null;
};

/** What the same thing costs on the open market. `perUnit` = per night (hotel) or per ticket (flight). */
export const MarketPrice = z.object({
  kind: z.enum(["hotel", "flight"]),
  perUnit: z.number().positive(),
  units: z.number().int().positive(),
  label: z.string(),
  source: z.enum(["nimble", "estimate"]),
  sampleSize: z.number().int().optional(),
  url: z.string().optional(),
});
export type MarketPrice = z.infer<typeof MarketPrice>;

export type Fairness = {
  kind: "hotel" | "flight";
  paidPerUnit: number;
  marketPerUnit: number;
  /** +12 = paid 12% above market */
  pct: number;
  verdict: "fair" | "high";
  source: MarketPrice["source"];
  label: string;
};

export type PolicyStatus = "approved" | "partial" | "flagged" | "rejected";

export type Excluded = {
  item: string;
  reason: string;
  /** dollars removed */
  amount: number;
  kind: "banned" | "personal" | "cap" | "category" | "weekend" | "merchant";
};

export type PolicyResult = {
  status: PolicyStatus;
  /** true when money should move now (approved or partial). agent C reads this. */
  allowed: boolean;
  amount: number;
  approvedAmount: number;
  excluded: Excluded[];
  /** reasons a human / receipt is needed before paying */
  flags: string[];
  needsReceipt: boolean;
  /** matched policy category, or null */
  category: string | null;
  /** set when a city per diem was applied */
  perDiemCity: CityKey | null;
  /** hotel/flight market comparison, when a market price was available */
  fairness: Fairness | null;
  /** one-line reason, fit for an SMS */
  reason: string;
  /** longer summary */
  message: string;
};
