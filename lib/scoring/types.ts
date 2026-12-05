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
};

export type Trip = {
  start: string; // ISO date or datetime
  end: string;
  city?: string;
  lat?: number;
  lng?: number;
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
};

export type EmailReceipt = {
  merchant: string;
  amount?: number;
  timestamp?: string;
};

export type ScoringContext = {
  calendarEvents: CalendarEvent[];
  trips: Trip[];
  office: Office;
  feedback: Feedback[];
  // optional: nothing else in the spec carries receipts yet
  receipts?: EmailReceipt[];
};

export type SignalKey =
  | "calendar"
  | "trip"
  | "office"
  | "merchantType"
  | "feedback"
  | "receipt";

export type SignalResult = {
  key: SignalKey;
  value: number; // 0..1
  weight: number;
  note?: string; // human readable, set when the signal says something useful
};

export type ScoreResult = {
  score: number;
  tier: Tier;
  signals: string[];
  reason: string;
  breakdown: SignalResult[];
};
