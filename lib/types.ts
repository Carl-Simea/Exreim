import type { SealedRecord } from "./sponsors/oasis-seal";

// Shared types. Transaction shape is the contract every agent codes against: change with care.

export type TransactionStatus =
  | "new"
  | "work"
  | "unsure"
  | "personal"
  | "paid"
  | "rejected"
  | "needs_approval";

export type Transaction = {
  id: string;
  employeeId: string;
  merchant: string;
  category: string;
  amount: number;
  timestamp: string; // ISO 8601
  lat: number;
  lng: number;
  status: TransactionStatus;
};

export type Tier = "work" | "unsure" | "personal";

export type Company = {
  id: string;
  name: string;
};

export type Employee = {
  id: string;
  companyId: string;
  name: string;
  phone: string; // E.164
  office: { lat: number; lng: number; city: string };
  home: { lat: number; lng: number };
  workHours: { start: number; end: number; days: number[] }; // 24h clock, days 0=Sun..6=Sat
  timezone: string;
};

export type CalendarEvent = {
  id: string;
  employeeId: string;
  title: string;
  kind: "client_dinner" | "travel" | "meeting" | "offsite";
  start: string; // ISO
  end: string; // ISO
  /** optional: plenty of real invites have no room/address */
  location?: { lat: number; lng: number; label: string };
};

// Written by the scoring agent, read by the dashboard.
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
  /** personal tier: details sealed by Oasis (lib/sponsors/oasis.ts); the tx row is redacted */
  private?: boolean;
  sealed?: SealedRecord;
};

export type Feedback = {
  transactionId: string;
  employeeId: string;
  answer: "work" | "personal";
  channel?: "sms" | "whatsapp" | "web";
  createdAt: string;
};

// Receipts found in the employee's email (feeds the scoring "receipt" signal).
export type EmailReceipt = {
  employeeId: string;
  merchant: string;
  amount: number;
  timestamp: string; // ISO
  subject?: string;
};
