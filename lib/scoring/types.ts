// Scoring-only types. Transaction itself lives in lib/types.ts (agent A).
import type { Transaction } from "../types";

export type { Transaction };

export type Tier = "work" | "unsure" | "personal";

export type CalendarEvent = {
  title: string;
  start: string; // ISO
  end: string; // ISO
  lat?: number;
  lng?: number;
  location?: string; // label, e.g. "Acme HQ, New York"
  kind?: string; // agent A's kind: client_dinner | travel | meeting | offsite
};

export type Trip = {
  id?: string;
  start: string; // ISO date or datetime
  end: string;
  city?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number; // with lat/lng: charges must be this close (default 150)
  confirmed?: boolean; // false = flight/hotel only, no work calendar evidence
  inferred?: boolean;
  evidence?: string[];
  events?: string[]; // every calendar event title on the trip
};

// optional client registry; without it clients are read from calendar titles
export type ClientRef = {
  name: string;
  aliases?: string[];
  project?: string; // default "<name> project"
  billable?: boolean; // default true
};

export type Office = {
  lat: number;
  lng: number;
  // hours in 24h local time, e.g. { start: 9, end: 18 }
  workHours: { start: number; end: number; days?: number[] };
  timeZone?: string; // IANA, e.g. "America/New_York". defaults to UTC
};

export type Feedback = {
  merchant: string;
  answer: string; // "Y" | "N" (also accepts yes/no/work/personal)
  employeeId?: string; // when set, only counts for that employee's charges
  timestamp?: string; // ISO, used for recency weighting
  amount?: number; // what the answered charge cost; makes learning amount-aware
};

export type EmailReceipt = {
  merchant: string;
  amount?: number;
  timestamp?: string;
  shipTo?: { label?: string; lat: number; lng: number }; // shipped orders only
  items?: { name: string; price?: number; quantity?: number }[]; // line items, when the receipt has them
};

export type ScoringContext = {
  calendarEvents: CalendarEvent[];
  trips: Trip[];
  office: Office;
  feedback: Feedback[];
  receipts?: EmailReceipt[];
  // the employee's other charges, used to infer trips from flights/hotels
  charges?: Transaction[];
  // "now" for recency weighting; defaults to the charge timestamp
  now?: string;
  clients?: ClientRef[];
  role?: string; // employee's job title, e.g. "Account Executive"
  // past billable tags for this employee (merchant -> client), for history-based suggestions
  billingHistory?: { merchant: string; client: string }[];
};

export type MerchantInfo = {
  raw: string;
  name: string; // cleaned, e.g. "Blue Bottle Coffee"
  category: string; // canonical, e.g. "coffee"
  source: "table" | "vector" | "search" | "cache" | "keyword" | "card" | "raw";
  similarity?: number; // vector match, 0..1
  evidence?: { title: string; url?: string; snippet: string }; // top You.com hit
  mock?: boolean; // came from a sponsor mock (no API key)
};

export type SignalKey = "calendar" | "trip" | "office" | "merchantType" | "feedback" | "receipt" | "shipping" | "recurring" | "role";

export type SignalResult = {
  key: SignalKey;
  value: number; // 0..1
  weight: number;
  note?: string; // short evidence, e.g. `during "Acme dinner"`
  detail?: string; // longer phrase used in the explanation sentence
  learned?: "work" | "personal"; // feedback signal: 3+ consistent answers
  applicable?: boolean; // false = left out of the score (e.g. office signal while traveling)
  items?: number; // receipt only: work share of the classified line items
  ref?: string; // calendar: matched event title; trip: trip id
};

export type Weights = Record<SignalKey, number>;

export type ScoringConfig = {
  weights: Weights;
  workThreshold: number;
  unsureThreshold: number;
  // knobs the eval can tune
  unconfirmedTripValue: number; // trip signal for flight+hotel with no work calendar
  neutralFeedback: number; // feedback value with no history
  learnAfter: number; // consistent answers needed before the learned override
  halfLifeDays: number; // feedback recency half-life
};

export type BreakdownBar = {
  key: SignalKey;
  label: string;
  weight: number; // max this bar can add
  value: number; // 0..1 how strongly it fired
  contribution: number; // weight * value
  note?: string;
  applicable: boolean;
};

export type ScoreResult = {
  score: number;
  tier: Tier;
  signals: string[];
  reason: string; // human sentence, always set
  explanation: string; // same as reason (kept for readability at call sites)
  merchant: MerchantInfo;
  breakdown: SignalResult[];
  bars: BreakdownBar[];
  learned?: "work" | "personal";
  guard?: string; // why the gift guard capped this at unsure
  billable?: import("./clients").BillableTag;
};
