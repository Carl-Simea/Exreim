// Shared types. Carl's text loop and Nyla's dashboard read ScoreResult.

export type Category =
  | "hotel"
  | "office_supplies"
  | "travel"
  | "transport"
  | "software"
  | "restaurant"
  | "coffee"
  | "groceries"
  | "streaming"
  | "entertainment"
  | "other";

export interface ReceiptItem {
  name: string;
  amount: number;
  alcohol?: boolean;
}

export interface Charge {
  id: string;
  employeeId: string;
  merchantRaw: string;
  amount: number;
  /** ISO 8601 with the LOCAL offset, e.g. "2026-12-04T19:40:00-05:00" */
  timestamp: string;
  lat: number;
  lng: number;
  receipt?: { items: ReceiptItem[] };
}

export interface Company {
  id: string;
  name: string;
  office: { lat: number; lng: number; city: string; address: string };
  workHours: { start: number; end: number }; // local hours, 24h
}

export interface Employee {
  id: string;
  companyId: string;
  name: string;
  phone: string;
  role: string;
  home: { lat: number; lng: number };
}

export interface CalendarEvent {
  id: string;
  employeeId: string;
  title: string;
  start: string; // ISO with offset
  end: string;
  location?: string;
}

export interface Trip {
  id: string;
  employeeId: string;
  city: string;
  lat: number;
  lng: number;
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  purpose: string;
}

/** Who identified the merchant: keyword map, You.com search, or neither (category "other"). */
export type MerchantSource = "keyword" | "youcom" | "fallback";

export interface MerchantInfo {
  name: string;
  category: Category;
  source: MerchantSource;
}

export type Bucket = "work" | "unsure" | "personal";

// ---- agent-a's contract (copied from Carl-Simea/Exreim@agent-a lib/types.ts; keep in sync) ----
export type Tier = "work" | "unsure" | "personal";

/** Written by the scoring agent, read by the dashboard. One per transaction (unique on transactionId). */
export type Decision = {
  transactionId: string;
  employeeId: string;
  tier: Tier;
  score?: number; // 0..1, higher = more likely work
  reason: string;
  signals: string[];
  createdAt: string; // ISO
  paidAt?: string; // ISO, set by payout
  amountPaid?: number;
  source?: "live" | "seed";
};

/** The agreed contract: { score, bucket, reasons } plus a few extras. */
export interface ScoreResult {
  chargeId: string;
  employeeId: string;
  merchant: MerchantInfo;
  source: MerchantSource; // same as merchant.source, top-level for the dashboard
  amount: number;
  timestamp: string;
  score: number; // 0..1
  bucket: Bucket;
  reasons: string[];
  explanation?: string; // Gemini one-liner, only for "unsure"
  scoredAt: string;
}
