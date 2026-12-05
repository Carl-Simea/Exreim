/**
 * Runs one demo purchase end to end and records it for the big screen. Server-only.
 *
 * Live path: forwards to agent C's POST /api/charge (the real pipeline: scoring, policy, payout,
 * SMS). Any phone number works: if /api/charge doesn't know the number, the purchase is retried
 * as a demo employee. Scoring signals are read from the `decisions` doc the pipeline wrote.
 * Local path (pipeline not reachable): a transparent stand-in scorer + the same policy engine.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { evaluate } from "@/lib/policy/engine";
import { getActivePolicy } from "@/lib/policy/store";
import type { Excluded, LineItem, PolicyResult } from "@/lib/policy/types";
import { latestEvents, saveEvent, type DemoEvent, type Outcome, type Rebill, type Signal } from "./events";
import { DINNER_LINE_BOXES } from "./dinner";
import { DINNER, type ScenarioKey } from "./scenarios";

export type Purchase = { scenario: ScenarioKey; phone: string; merchant: string; category: string; amount: number; items: LineItem[] };

const Live = z
  .object({
    orderId: z.string().optional(),
    score: z.object({ tier: z.enum(["work", "unsure", "personal"]), score: z.number().optional(), reason: z.string().optional() }).loose().optional(),
    action: z.string().optional(),
    outcome: z.string().optional(),
    payout: z.object({ amount: z.number(), status: z.string().optional() }).loose().optional(),
    policy: z
      .object({
        approvedAmount: z.number(),
        status: z.string().optional(),
        message: z.string().optional(),
        excluded: z.array(z.object({ item: z.string(), reason: z.string(), amount: z.number(), kind: z.string().optional() }).loose()).catch([]).default([]),
      })
      .loose()
      .optional(),
  })
  .loose();
type Live = z.infer<typeof Live>;

const round = (n: number) => Math.round(n * 100) / 100;
// seeded NYC office (lib/seed.ts OFFICE)
const DEMO_OFFICE = { lat: 40.7549, lng: -73.984 };

/** The client dinner is on the buyer's calendar, so scoring and the Monk rebill both know the client. */
async function putDinnerOnCalendar(phone: string) {
  try {
    const { deps } = await import("@/lib/payout/deps");
    const { findOrCreateDemoEmployee } = await import("@/lib/demo-employee");
    const c = await deps.collections();
    const emp = await findOrCreateDemoEmployee(c, phone);
    if (!emp) return;
    await c.calendar.insertOne({
      id: `ev_demo_${Date.now()}`,
      employeeId: emp.id,
      title: "Dinner w/ Northwind CFO",
      kind: "client_dinner",
      start: new Date(Date.now() - 90 * 60_000).toISOString(),
      end: new Date(Date.now() + 30 * 60_000).toISOString(),
      location: { lat: DEMO_OFFICE.lat, lng: DEMO_OFFICE.lng, label: "Bayside Grill" },
    });
  } catch (e) {
    console.error("[demo] calendar insert failed", e);
  }
}

/** The real Monk rebill the pipeline wrote on the payout row, if any. */
async function monkRebill(txId: string | null | undefined): Promise<Rebill | null> {
  if (!txId) return null;
  try {
    const { deps } = await import("@/lib/payout/deps");
    const row = await (await deps.db()).collection("payouts").findOne({ transactionId: txId });
    const r = row?.rebill as { invoiceNumber?: string; clientName?: string; amount?: number; status?: string } | undefined;
    if (!r?.invoiceNumber) return null;
    return { client: r.clientName ?? "client", invoice: r.invoiceNumber, amount: Number(r.amount) || 0, terms: "Net 30", live: r.status !== "mocked" };
  } catch {
    return null;
  }
}
const usd = (n: number) => `$${n.toFixed(2)}`;

async function demoPhone(): Promise<string | null> {
  if (process.env.DEMO_PHONE) return process.env.DEMO_PHONE;
  if (!process.env.MONGODB_URI) return null;
  try {
    const { collections } = await import("@/lib/db");
    const c = await collections();
    const e = await c.employees.findOne({ phone: { $exists: true, $ne: "" } }, { projection: { phone: 1 } });
    return typeof e?.phone === "string" ? e.phone : null;
  } catch {
    return null;
  }
}

async function postCharge(origin: string, p: Purchase, phone: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${origin}/api/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone,
      merchant: p.merchant,
      category: p.category,
      amount: p.amount,
      timestamp: new Date().toISOString(),
      // in-store buys happen at the store next to the office; a subscription is online: no place, no cart
      ...(p.scenario === "netflix" ? {} : { items: p.items, lat: DEMO_OFFICE.lat, lng: DEMO_OFFICE.lng }),
      // Corner Pharmacy + sneaks: always ask (DEMO_MODE), so the Y/N text fires and policy has the last word.
      // Paperline, the client dinner and the bar tab are claimed as work: straight to policy.
      demo: p.scenario === "office" || p.scenario === "beer" || p.scenario === "giftcard" ? true : p.scenario === "netflix" ? false : "work",
      // the dinner is work because of the calendar; the cart still goes to policy (drinks get cut)
      ...(p.scenario === "dinner" ? { scoreCart: false } : {}),
    }),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null; // e.g. the HTML 404 page when /api/charge isn't deployed on this branch
  }
  return { status: res.status, body };
}

async function liveCharge(origin: string, p: Purchase): Promise<{ data: Live; note: string | null } | null> {
  try {
    let r = await postCharge(origin, p, p.phone);
    let note: string | null = null;
    if (r.status === 404 && r.body && typeof r.body === "object" && "error" in r.body) {
      const fallback = await demoPhone();
      if (!fallback) return null;
      r = await postCharge(origin, p, fallback);
      note = "phone not on file, ran as the demo employee";
    }
    if (r.status < 200 || r.status >= 300 || !r.body) return null;
    const parsed = Live.safeParse(r.body);
    return parsed.success ? { data: parsed.data, note } : null;
  } catch (e) {
    console.error("[demo] live pipeline unreachable", e);
    return null;
  }
}

async function liveSignals(txId: string | undefined): Promise<Signal[]> {
  if (!txId) return [];
  try {
    const { collections } = await import("@/lib/db");
    const c = await collections();
    const d = await c.decisions.findOne({ transactionId: txId });
    const raw: unknown = d?.signals;
    if (!Array.isArray(raw)) return [];
    return raw.filter((s): s is string => typeof s === "string").slice(0, 7).map(toSignal);
  } catch {
    return [];
  }
}

function toSignal(s: string): Signal {
  const [label, ...rest] = s.split(/:\s+|\s+[–-]\s+/);
  const t = s.toLowerCase();
  const lean = /personal|weekend|late|home|never|subscription|-\d|−/.test(t) ? "personal" : /work|office|calendar|meeting|client|trip|receipt|\+\d/.test(t) ? "work" : "neutral";
  return { label: label.trim(), note: rest.join(": ").trim() || null, lean, strength: lean === "neutral" ? 0.3 : 0.8 };
}

/** Stand-in scorer for when the real pipeline isn't reachable. Plain, readable rules. */
function localSignals(p: Purchase, result: PolicyResult): { signals: Signal[]; tier: DemoEvent["tier"]; score: number } {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/New_York" }).format(new Date()));
  const dow = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/New_York" }).format(new Date());
  const weekday = !["Sat", "Sun"].includes(dow);
  const cut = result.excluded.filter((e) => e.kind === "banned" || e.kind === "personal").reduce((s, e) => s + e.amount, 0);
  const workShare = p.amount > 0 ? Math.max(0, 1 - cut / p.amount) : 0;
  const signals: Signal[] = [];
  if (p.scenario === "netflix") {
    signals.push({ label: "Merchant", note: "Netflix · streaming subscription", lean: "personal", strength: 0.9 });
    signals.push({ label: "History", note: "same charge every month, always personal", lean: "personal", strength: 1 });
    signals.push({ label: "Calendar", note: "no meeting", lean: "neutral", strength: 0.2 });
    signals.push({ label: "Location", note: "online, not at the office", lean: "personal", strength: 0.6 });
  } else {
    signals.push({ label: "Merchant", note: p.scenario === "dinner" ? "Bayside Grill · restaurant near client HQ" : `${p.merchant} · ${p.category}`, lean: p.scenario === "dinner" ? "work" : "neutral", strength: 0.5 });
    signals.push({ label: "Location", note: "2 blocks from the office", lean: "work", strength: 0.7 });
    signals.push(
      p.scenario === "dinner"
        ? { label: "Calendar", note: "“Dinner w/ Northwind CFO” 7:30pm", lean: "work", strength: 1 }
        : { label: "Calendar", note: "no meeting, but a team stock-up on the to-do list", lean: "neutral", strength: 0.3 },
    );
    signals.push({ label: "Time", note: `${weekday ? "weekday" : "weekend"}, ${hour}:00`, lean: weekday && hour >= 8 && hour <= 19 ? "work" : "neutral", strength: 0.5 });
    signals.push({ label: "Receipt", note: `${Math.round(workShare * 100)}% of the lines look like work`, lean: workShare >= 0.5 ? "work" : "personal", strength: Math.max(workShare, 1 - workShare) });
  }
  const score = signals.reduce((s, x) => s + (x.lean === "work" ? x.strength : x.lean === "personal" ? -x.strength : 0), 0);
  const tier = p.scenario === "netflix" ? "personal" : score >= 1 ? "work" : score <= -1 ? "personal" : "unsure";
  return { signals, tier, score: Math.round(Math.max(0, Math.min(1, 0.5 + score / 5)) * 100) / 100 };
}

function cutReason(ex: Pick<Excluded, "item" | "reason">[]): string {
  return ex.map((e) => `${e.item}: ${e.reason}`).join(" · ");
}

function outcomeFrom(p: Purchase, tier: DemoEvent["tier"], policy: { approvedAmount: number; status?: string; message?: string; flags?: string[]; excluded: Excluded[] } | null, live: Live | null, tierReason: string | null): Outcome {
  const excluded = policy?.excluded ?? [];
  if (tier === "personal") return { kind: "personal", paid: 0, title: "Marked personal", reason: tierReason ?? "this looks like a personal purchase", excluded };
  if (policy?.status === "rejected" || (policy && policy.approvedAmount <= 0 && excluded.length))
    return { kind: "blocked", paid: 0, title: "Blocked", reason: cutReason(excluded) || policy.message || "not covered by policy", excluded };
  if (policy?.status === "flagged") return { kind: "held", paid: 0, title: "Held for review", reason: policy.flags?.join(" · ") || policy.message || "needs a human look", excluded };
  if (tier === "unsure" && (!live || live.action === "texted")) return { kind: "texted", paid: 0, title: "Asked: was this for work?", reason: "they answer Y or N on the checkout screen", excluded };
  const paid = round(live?.payout?.amount ?? policy?.approvedAmount ?? 0);
  if (!policy && !live?.payout) return { kind: "pending", paid: 0, title: "Checking…", reason: "", excluded };
  const partial = paid < p.amount - 0.005;
  return {
    kind: partial ? "partial" : "paid",
    paid,
    title: `${usd(paid)} paid back`,
    reason: partial ? `${usd(round(p.amount - paid))} not covered: ${cutReason(excluded)}` : "within policy, paid in full",
    excluded,
  };
}

function rebillFor(paid: number): Rebill {
  const d = new Date();
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return { client: "Northwind Traders", invoice: `RB-${ymd}-${randomBytes(3).toString("hex").toUpperCase()}`, amount: paid, terms: "Net 30", live: false };
}

export async function runPurchase(p: Purchase, origin: string): Promise<DemoEvent> {
  const startedAt = Date.now();
  const ev: DemoEvent = {
    id: `demo_${startedAt.toString(36)}${randomBytes(2).toString("hex")}`,
    scenario: p.scenario,
    startedAt,
    finishedAt: null,
    merchant: p.merchant,
    amount: p.amount,
    items: p.scenario === "dinner" ? DINNER_BOXED : p.items,
    signals: [],
    tier: null,
    score: null,
    outcome: { kind: "pending", paid: 0, title: "Checking…", reason: "", excluded: [] },
    source: "live",
    rebill: null,
    note: null,
    phone: p.phone,
  };
  await saveEvent(ev); // the big screen starts its stopwatch now

  const policy = await getActivePolicy();
  const local = evaluate({ amount: p.amount, merchant: p.merchant, category: p.category, timestamp: new Date().toISOString() }, p.items, policy.rules, { hasReceipt: true });
  if (p.scenario === "dinner") await putDinnerOnCalendar(p.phone);
  const live = await liveCharge(origin, p);
  ev.txId = live?.data.orderId ?? null;
  // sneaks: the employee says "yes, it's work" right away, so the policy is what has to stop it
  if (live && ev.txId && (p.scenario === "beer" || p.scenario === "giftcard") && live.data.action === "texted") {
    const { handleReply } = await import("@/lib/notify/reply");
    await handleReply(p.phone, "Y", { channel: "sms", transactionId: ev.txId }).catch((e) => console.error("[demo] auto-reply failed", e));
  }

  if (live) {
    const d = live.data;
    ev.signals = await liveSignals(d.orderId);
    if (!ev.signals.length && d.score?.reason) ev.signals = [{ label: "Scoring", note: d.score.reason, lean: d.score.tier === "work" ? "work" : d.score.tier === "personal" ? "personal" : "neutral", strength: 0.8 }];
    ev.tier = d.score?.tier ?? null;
    ev.score = d.score?.score ?? null;
    const pol = d.policy
      ? { approvedAmount: d.policy.approvedAmount, status: d.policy.status, message: d.policy.message, excluded: d.policy.excluded.map((e) => ({ item: e.item, reason: e.reason, amount: e.amount, kind: "banned" as const })) }
      : ev.tier === "work"
        ? { approvedAmount: local.approvedAmount, status: local.status, message: local.message, flags: local.flags, excluded: local.excluded }
        : null;
    ev.outcome = outcomeFrom(p, ev.tier, pol, d, d.score?.reason ?? null);
    ev.note = live.note;
  } else {
    const s = localSignals(p, local);
    ev.source = "local";
    ev.signals = s.signals;
    ev.tier = s.tier;
    ev.score = s.score;
    ev.outcome = outcomeFrom(p, s.tier, { approvedAmount: local.approvedAmount, status: local.status, message: local.message, flags: local.flags, excluded: local.excluded }, null, p.scenario === "netflix" ? "Netflix is a personal streaming subscription" : null);
  }
  if (p.scenario === "dinner" && ev.outcome.paid > 0) ev.rebill = (await monkRebill(ev.txId)) ?? rebillFor(ev.outcome.paid);
  ev.finishedAt = ev.outcome.kind === "texted" || ev.outcome.kind === "pending" ? null : Date.now();
  await saveEvent(ev);
  // auto-answered sneaks: read the policy outcome back now
  if (ev.outcome.kind === "texted" && (p.scenario === "beer" || p.scenario === "giftcard")) {
    const [fresh] = (await latestEvents(10)).filter((x) => x.id === ev.id);
    if (fresh) return fresh;
  }
  console.info(`[demo] ${p.scenario} ${p.merchant} ${usd(p.amount)} -> ${ev.outcome.kind} ${usd(ev.outcome.paid)} (${ev.source}, ${Date.now() - startedAt}ms)`);
  return ev;
}

/** the printed dinner receipt, with where each line sits on the image (see dinner.ts) */
const DINNER_BOXED = DINNER.items.map((it, i) => ({ ...it, box: DINNER_LINE_BOXES[i] }));
