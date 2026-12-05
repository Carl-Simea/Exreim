// Shared test setup: fake db, captured texts, fake Stripe, fixed clock, fake receipt parser.
import type { Db } from "mongodb";
import type Stripe from "stripe";
import type { Collections } from "@/lib/db";
import { DEFAULT_RULES } from "@/lib/policy/defaults";
import { evaluate } from "@/lib/policy/engine";
import type { Receipt } from "@/lib/policy/receipt";
import { setSmsTransport } from "@/lib/notify/sms";
import { resetDeps, setDeps } from "../deps";
import { resetLedgerCache, type LedgerRow } from "../ledger";
import { resetRebillCache } from "../rebill";
import { resetTimingCache } from "../timing";
import { setStripeClient } from "../stripe";
import { setCdpClient } from "../usdc";
import { setMonkFetch } from "@/lib/sponsors/monk";
import { FakeDb } from "./fake-db";

export const MAYA = {
  id: "emp_maya",
  companyId: "co_acme",
  name: "Maya Chen",
  phone: "+15555550101",
  office: { lat: 40.7128, lng: -74.006, city: "New York" },
  home: { lat: 40.68, lng: -73.97 },
  workHours: { start: 9, end: 18, days: [1, 2, 3, 4, 5] },
  timezone: "UTC",
};
export const MANAGER_PHONE = "+15555550199";

// Wed 2026-12-02 14:00 UTC: inside work hours
export const NOW = new Date("2026-12-02T14:00:00.000Z");

export type Harness = ReturnType<typeof setup>;

export function setup(opts: { stripeFails?: number } = {}) {
  const db = new FakeDb();
  const sms: { to: string; body: string; channel: "sms" | "whatsapp" }[] = [];
  const stripeCalls: { params: Stripe.PaymentIntentCreateParams; idempotencyKey?: string }[] = [];
  let clock = NOW.getTime();
  let failuresLeft = opts.stripeFails ?? 0;
  let receipt: Partial<Receipt> | Error = {};

  for (const k of ["TWILIO_TOKEN", "TWILIO_SID", "TWILIO_NUMBER", "STRIPE_SECRET_KEY", "STRIPE_PAYOUT_DESTINATION", "PAYOUT_RAIL", "USDC_RECIPIENT", "PUBLIC_BASE_URL", "NEXT_PUBLIC_APP_URL", "APPROVE_API_TOKEN", "MONK_EXPORT_URL", "MONK_API_KEY", "MONK_AR_INVOICE_URL", "DEMO_MODE", "TWILIO_WHATSAPP_FROM", "TWILIO_SANDBOX_CODE", "DEMO_REAL_SMS", "DEMO_MOCK_TEXTS", "SMS_MODE", "MESSAGING_ENABLED"]) {
    delete process.env[k];
  }
  process.env.MANAGER_PHONE = MANAGER_PHONE;

  resetDeps();
  resetLedgerCache();
  resetRebillCache();
  resetTimingCache();
  setDeps({
    db: async () => db as unknown as Db,
    collections: async () => db.collections() as unknown as Collections,
    now: () => new Date(clock),
    getActiveRules: async () => DEFAULT_RULES,
    // agent D's real engine with default rules; the live variant only adds Mongo history
    checkPolicy: async (tx, items) => evaluate(tx, items, DEFAULT_RULES, { timezone: "UTC" }),
    fetchMedia: async () => ({ data: Buffer.from("fake-jpeg"), mimeType: "image/jpeg" }),
    parseReceipt: async () => {
      if (receipt instanceof Error) return { ok: false, error: receipt.message };
      return {
        ok: true,
        receipt: { merchant: "?", total: null, subtotal: null, tax: null, tip: null, items: [], ...receipt },
        source: "mock" as const,
        warnings: [],
      };
    },
  });
  setSmsTransport(async (to, body, channel) => {
    sms.push({ to, body, channel });
    return { sid: `SM${sms.length}` };
  });
  setStripeClient({
    paymentIntents: {
      create: async (params: Stripe.PaymentIntentCreateParams, o?: Stripe.RequestOptions) => {
        stripeCalls.push({ params, idempotencyKey: o?.idempotencyKey });
        if (failuresLeft > 0) {
          failuresLeft--;
          throw new Error("stripe is down");
        }
        const id = `pi_${stripeCalls.length}`;
        return { id, latest_charge: { receipt_url: `https://pay.stripe.com/receipts/${id}` } };
      },
    },
    transfers: { create: async () => { throw new Error("not used"); } },
  } as unknown as Parameters<typeof setStripeClient>[0]);
  setCdpClient(null);
  setMonkFetch(null);

  return {
    db,
    sms,
    stripeCalls,
    advance(ms: number) { clock += ms; },
    setReceipt(r: Partial<Receipt> | Error) { receipt = r; },
    textsTo(phone: string) { return sms.filter((s) => s.to === phone).map((s) => s.body); },
    lastTextTo(phone: string) { return sms.filter((s) => s.to === phone).at(-1)?.body; },
    async seed() {
      await db.collection("employees").insertOne({ ...MAYA });
    },
    async addTx(t: Partial<{ id: string; merchant: string; category: string; amount: number; status: string; timestamp: string }>) {
      const tx = {
        id: t.id ?? `tx_${Math.random().toString(36).slice(2, 10)}`,
        employeeId: MAYA.id,
        merchant: t.merchant ?? "Uber",
        category: t.category ?? "rideshare",
        amount: t.amount ?? 23,
        timestamp: t.timestamp ?? new Date(clock).toISOString(),
        lat: MAYA.office.lat,
        lng: MAYA.office.lng,
        status: t.status ?? "unsure",
      };
      await db.collection("transactions").insertOne(tx);
      await db.collection("decisions").insertOne({
        transactionId: tx.id, employeeId: MAYA.id, tier: "unsure", reason: "", signals: [], createdAt: tx.timestamp,
      });
      return tx;
    },
    payouts() { return db.collection("payouts").rows as unknown as LedgerRow[]; },
    tx(id: string): Record<string, unknown> {
      const t = db.collection("transactions").rows.find((r) => r.id === id);
      if (!t) throw new Error(`no transaction ${id}`);
      return t;
    },
  };
}

/** Build a Twilio webhook request like the real one (form-encoded). */
export function twilioRequest(params: Record<string, string>, headers: Record<string, string> = {}, path = "/api/sms") {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(params).toString(),
  });
}

export function jsonRequest(url: string, body: unknown, method = "POST", headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${url}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}
