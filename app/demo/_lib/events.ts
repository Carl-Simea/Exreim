/**
 * Demo stage events: one per purchase, so the big screen can show the newest charge live.
 * MongoDB `demoEvents` when configured (shared across serverless instances), memory otherwise.
 */
import type { Box, Excluded, LineItem } from "@/lib/policy/types";

export type Scenario = "office" | "supplies" | "dinner" | "bar" | "beer" | "giftcard" | "netflix";

export type Signal = { label: string; note: string | null; lean: "work" | "personal" | "neutral"; strength: number };

export type Outcome = {
  kind: "paid" | "partial" | "blocked" | "personal" | "held" | "texted" | "pending";
  paid: number;
  title: string;
  reason: string;
  excluded: Excluded[];
};

export type Rebill = { client: string; invoice: string; amount: number; terms: string; live: boolean };

export type DemoEvent = {
  id: string;
  scenario: Scenario;
  startedAt: number;
  finishedAt: number | null;
  merchant: string;
  amount: number;
  items: (LineItem & { box?: Box })[];
  signals: Signal[];
  tier: "work" | "unsure" | "personal" | null;
  score: number | null;
  outcome: Outcome;
  source: "live" | "local";
  rebill: Rebill | null;
  note: string | null;
  /** /api/charge transaction id, to follow the charge after the Y reply */
  txId?: string | null;
  /** buyer's phone, server-side only (stripped before the stage gets it) */
  phone?: string;
  /** texts sent to the buyer for this charge, and which channel each went through */
  messages?: StageMessage[];
};

/** sid = Twilio message SID (search it in the Twilio logs); error = Twilio's code + message when it refused */
export type StageMessage = { body: string; channel: "sms" | "whatsapp"; mocked: boolean; failed: boolean; at: number; sid?: string; error?: string; template?: boolean };

type Doc = DemoEvent & { _id: string };

const mem = globalThis as unknown as { __demoEvents?: Map<string, DemoEvent> };
mem.__demoEvents ??= new Map();

async function col() {
  if (!process.env.MONGODB_URI) return null;
  try {
    const { getDb } = await import("@/lib/db");
    return (await getDb()).collection<Doc>("demoEvents");
  } catch (e) {
    console.error("[demo] mongo unavailable", e);
    return null;
  }
}

export async function saveEvent(e: DemoEvent): Promise<void> {
  mem.__demoEvents!.set(e.id, e);
  try {
    const c = await col();
    if (c) await c.replaceOne({ _id: e.id }, e, { upsert: true });
  } catch (err) {
    console.error("[demo] save failed", err);
  }
}

export async function latestEvents(n = 6): Promise<DemoEvent[]> {
  let list: DemoEvent[] = [...mem.__demoEvents!.values()];
  try {
    const c = await col();
    if (c) {
      const docs = await c.find({}, { projection: { _id: 0 } }).sort({ startedAt: -1 }).limit(n).toArray();
      const byId = new Map(list.map((e) => [e.id, e]));
      for (const d of docs) byId.set(d.id, d);
      list = [...byId.values()];
    }
  } catch (err) {
    console.error("[demo] read failed", err);
  }
  const out = list.sort((a, b) => b.startedAt - a.startedAt).slice(0, n);
  const fresh = await Promise.all(out.map(refresh));
  return Promise.all(fresh.map(withMessages));
}

/** Texts this charge triggered: everything sent to the buyer's phone from the purchase until the next one. */
async function withMessages(e: DemoEvent, i: number, all: DemoEvent[]): Promise<DemoEvent> {
  if (!e.phone || Date.now() - e.startedAt > 30 * 60_000) return e;
  try {
    const { deps } = await import("@/lib/payout/deps");
    const next = all.slice(0, i).reverse().find((x) => x.phone === e.phone);
    const until = next ? new Date(next.startedAt).toISOString() : "9999";
    const rows = await (await deps.db())
      .collection("messages")
      .find({ to: e.phone, createdAt: { $gte: new Date(e.startedAt - 1000).toISOString(), $lt: until } })
      .sort({ createdAt: 1 })
      .limit(6)
      .toArray();
    return {
      ...e,
      messages: rows.map((m) => ({
        body: String(m.body ?? ""),
        channel: m.channel === "whatsapp" ? "whatsapp" : "sms",
        mocked: Boolean(m.mocked),
        failed: m.sid === "failed",
        at: Date.parse(String(m.createdAt)) || 0,
        ...(m.mocked ? {} : { sid: String(m.sid ?? ""), ...(m.error ? { error: String(m.error) } : {}), ...(m.template ? { template: true } : {}) }),
      })),
    };
  } catch {
    return e;
  }
}

/** One charge, fresh (payout picked up, messages attached). For the buyer's confirmation screen. */
export async function getEvent(id: string): Promise<DemoEvent | null> {
  let e: DemoEvent | null = mem.__demoEvents!.get(id) ?? null;
  try {
    const c = await col();
    if (c) {
      const d = await c.findOne({ _id: id }, { projection: { _id: 0 } });
      if (d) e = d;
    }
  } catch (err) {
    console.error("[demo] read failed", err);
  }
  if (!e) return null;
  return withMessages(await refresh(e), 0, [e]);
}

/** Paid-back counter for the big screen: every reimbursement that's actually been paid. */
let statsCache: { at: number; v: { paidCount: number; paidTotal: number } } | null = null;
export async function paidStats(): Promise<{ paidCount: number; paidTotal: number }> {
  if (statsCache && Date.now() - statsCache.at < 1500) return statsCache.v;
  try {
    const { deps } = await import("@/lib/payout/deps");
    // count = same number the dashboard shows (every paid reimbursement, history included);
    // total = what was paid back live today (real payout rows)
    const [count, rows] = await Promise.all([
      (await deps.collections()).decisions.countDocuments({ paidAt: { $exists: true } }),
      (await deps.db()).collection("payouts").find({ status: "paid" }, { projection: { amount: 1 } }).toArray(),
    ]);
    const v = { paidCount: count, paidTotal: Math.round(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0) * 100) / 100 };
    statsCache = { at: Date.now(), v };
    return v;
  } catch {
    return statsCache?.v ?? { paidCount: 0, paidTotal: 0 };
  }
}

/** A "texted" charge is finished by the employee's Y (or N): pick up the payout the pipeline wrote. */
async function refresh(e: DemoEvent): Promise<DemoEvent> {
  if (e.outcome.kind !== "texted" || !e.txId) return e;
  try {
    const { deps } = await import("@/lib/payout/deps");
    const c = await deps.collections();
    const [tx, payout] = await Promise.all([
      c.transactions.findOne({ id: e.txId }),
      (await deps.db()).collection("payouts").findOne({ transactionId: e.txId }),
    ]);
    if (!tx) return e;
    const excluded = (payout?.policy?.excluded ?? []) as Excluded[];
    const usd = (n: number) => `$${n.toFixed(2)}`;
    let next: DemoEvent | null = null;
    if (tx.status === "personal") {
      next = { ...e, outcome: { kind: "personal", paid: 0, title: "Marked personal", reason: "they answered N", excluded: [] } };
    } else if (payout?.status === "paid") {
      const paid = Number(payout.amount) || 0;
      const partial = paid < e.amount - 0.005;
      next = {
        ...e,
        outcome: {
          kind: partial ? "partial" : "paid",
          paid,
          title: `${usd(paid)} paid back`,
          reason: partial ? `${usd(e.amount - paid)} not covered: ${excluded.map((x) => `${x.item}: ${x.reason}`).join(" · ")}` : "within policy, paid in full",
          excluded,
        },
      };
      const at = Date.parse(String(payout.paidAt ?? payout.updatedAt ?? "")) || Date.now();
      next.finishedAt = at;
    } else if (payout?.status === "rejected" || tx.status === "rejected") {
      next = { ...e, finishedAt: Date.now(), outcome: { kind: "blocked", paid: 0, title: "Blocked", reason: excluded.map((x) => `${x.item}: ${x.reason}`).join(" · ") || "not covered by policy", excluded } };
    } else if (payout?.status === "needs_approval") {
      next = { ...e, finishedAt: Date.now(), outcome: { kind: "held", paid: 0, title: "Held for review", reason: String(payout.reason ?? "needs a manager"), excluded } };
    }
    if (!next) return e;
    if (next.finishedAt == null) next.finishedAt = Date.now();
    await saveEvent(next);
    return next;
  } catch (err) {
    console.error("[demo] refresh failed", err);
    return e;
  }
}

export async function resetEvents(): Promise<void> {
  mem.__demoEvents!.clear();
  statsCache = null;
  try {
    const c = await col();
    if (c) await c.deleteMany({});
  } catch (err) {
    console.error("[demo] reset failed", err);
  }
}
