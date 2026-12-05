// Billable client/project tagging. Deterministic: money follows from this tag (agent C invoices it
// through Monk), so no LLM is involved. Sources, strongest first:
//   1. the calendar event this charge matched ("Acme client dinner" -> Acme)
//   2. the trip it belongs to (flight/hotel/meals on the "Brightline kickoff" trip -> Brightline)
//   3. history: this employee's past charges at this merchant were billed to one client -> suggestion only

import { distanceKm } from "./geo";
import type { CalendarEvent, ClientRef, ScoringContext, SignalResult, Transaction, Trip } from "./types";

export type BillableTag = {
  client: string;
  project: string;
  via: "calendar" | "trip" | "history";
  evidence: string; // e.g. calendar event title
  confidence: number; // 0..1
  autoBill: boolean; // false = suggestion, needs a human tap before invoicing
};

const INTERNAL =
  /\b(standup|stand-up|1:1|one on one|new hire|onboarding|sprint|planning|design review|architecture|retro|all hands|all-hands|interview|internal|offsite prep|board prep|arch review|lunch & learn|happy hour|release|on-call|handoff)\b/i;

const NAME = "([A-Z][\\w&.'-]*(?:\\s+[A-Z][\\w&.'-]*){0,3})";
const PATTERNS: RegExp[] = [
  new RegExp(`^(?:client|customer)\\s+(?:lunch|dinner|breakfast|meeting|call|visit|drinks)\\s*[:@-]\\s*${NAME}`, "i"), // "Client lunch: Harbor Mutual"
  new RegExp(`^${NAME}\\s+-\\s+`), // "Midway Logistics - integration working session"
  /\b(?:w\/|with|for)\s+(?:the\s+)?([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})/, // "Dinner w/ Brightline Capital", "Lunch with Acme Health (Dana)"
  /^(?:onsite|visit|workshop|meeting|call|demo|pitch)\s*[:@-]\s*([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})/i, // "Onsite: Northwind HQ workshop"
  /^([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3}?)\s+(?:client|customer)\b/, // "Acme client dinner"
  /^([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3}?)\s+(?:kickoff|kick-off|onsite|QBR|workshop|renewal|wrap-up|summit|pitch|demo|visit)\b/, // "Brightline Capital kickoff"
  /^([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3}?)\s*:\s/, // "Chicago: Northwind onsite" handled below, "Acme: QBR prep"
];

const STOP_TAIL = /\s+(?:HQ|Office|Offices|Team|Execs|Folks|Contacts|People|Workshop|Onsite|Day\s*\d+|-\s*Day\s*\d+)$/i;
const NOT_CLIENT = /^(Dinner|Lunch|Breakfast|Coffee|Drinks|Flight|Chicago|New York|NYC|SF|Austin|San Diego|Team|Q\d|The|Vendor|Client|Release|Sprint|Quarterly)$/i;
// conferences and public events aren't a client
const PUBLIC_EVENT = /\b(conference|conf|summit|expo|meetup|devopsdays|re:invent|dreamforce)\b/i;
const TRAVEL_EVENT = /\b(flight|fly|train|amtrak)\b|->/i;

function clean(name: string): string | null {
  let n = name.replace(/\(.*$/, "").replace(/[,;].*$/, "").trim();
  for (let i = 0; i < 3; i++) n = n.replace(STOP_TAIL, "").trim();
  if (!n || NOT_CLIENT.test(n) || n.length < 2) return null;
  return n;
}

/** "Dinner w/ Brightline Capital" -> "Brightline Capital". null for internal meetings. */
export function extractClient(title: string, clients?: ClientRef[]): ClientRef | null {
  if (clients?.length) {
    for (const c of clients) {
      const names = [c.name, ...(c.aliases ?? [])];
      if (names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(title))) return c;
    }
  }
  if (INTERNAL.test(title) || PUBLIC_EVENT.test(title)) return null;
  // "Chicago: Northwind onsite" -> look after the city prefix too
  const candidates = [title, title.replace(/^[^:]+:\s*/, "")];
  for (const t of candidates) {
    for (const re of PATTERNS) {
      const m = t.match(re);
      const name = m?.[1] ? clean(m[1]) : null;
      if (name) return { name };
    }
  }
  return null;
}

// "Lonestar" and "Lonestar Energy" on the same calendar are one client: map short names to the longest
const canonCache = new WeakMap<ScoringContext, Map<string, string>>();
function canonicalNames(ctx: ScoringContext): Map<string, string> {
  const hit = canonCache.get(ctx);
  if (hit) return hit;
  const names = new Set<string>();
  for (const ev of ctx.calendarEvents ?? []) {
    const c = extractClient(ev.title, ctx.clients);
    if (c) names.add(c.name);
  }
  const map = new Map<string, string>();
  const all = [...names];
  for (const n of all) {
    const longer = all
      .filter((m) => m !== n && m.toLowerCase().startsWith(n.toLowerCase() + " "))
      .sort((a, b) => b.length - a.length)[0];
    map.set(n, longer ?? n);
  }
  canonCache.set(ctx, map);
  return map;
}

export function clientIn(title: string, ctx: ScoringContext): ClientRef | null {
  const c = extractClient(title, ctx.clients);
  if (!c) return null;
  const name = canonicalNames(ctx).get(c.name) ?? c.name;
  return name === c.name ? c : (ctx.clients?.find((x) => x.name === name) ?? { ...c, name });
}

export function projectFor(c: ClientRef): { project: string; billable: boolean } {
  return { project: c.project ?? `${c.name} project`, billable: c.billable ?? true };
}

function eventAt(ctx: ScoringContext, title: string): CalendarEvent | undefined {
  return ctx.calendarEvents.find((e) => e.title === title);
}

export function tagBillable(
  tx: Transaction,
  ctx: ScoringContext,
  breakdown: SignalResult[],
  trips: Trip[],
  tier: "work" | "unsure" | "personal",
  history?: { merchant: string; client: string }[]
): BillableTag | null {
  const cal = breakdown.find((s) => s.key === "calendar");
  if (cal?.ref && cal.value >= 0.6) {
    const c = clientIn(cal.ref, ctx);
    if (c) {
      const { project, billable } = projectFor(c);
      if (billable) {
        const ev = eventAt(ctx, cal.ref);
        const near = ev?.lat != null && ev.lng != null ? distanceKm(tx.lat, tx.lng, ev.lat, ev.lng) <= 2 : false;
        const confidence = near ? 0.95 : 0.8;
        return { client: c.name, project, via: "calendar", evidence: cal.ref, confidence, autoBill: tier === "work" && confidence >= 0.8 };
      }
    }
  }

  const trip = breakdown.find((s) => s.key === "trip");
  if (trip?.ref && trip.value >= 1) {
    const t = trips.find((x) => x.id === trip.ref);
    // every non-travel meeting on the trip must be for the same client; a conference trip
    // with one client dinner is not billable as a whole (the dinner itself still tags via calendar)
    const titles = (t?.events ?? []).filter((e) => !TRAVEL_EVENT.test(e));
    const found = new Map<string, ClientRef>();
    let unattributed = 0;
    for (const title of titles) {
      const c = clientIn(title, ctx);
      if (c) found.set(c.name, c);
      else unattributed++;
    }
    if (found.size === 1 && unattributed === 0) {
      const c = [...found.values()][0];
      const { project, billable } = projectFor(c);
      if (billable) return { client: c.name, project, via: "trip", evidence: titles[0], confidence: 0.75, autoBill: tier === "work" };
    }
  }

  if (history?.length && tier !== "personal") {
    const counts = new Map<string, number>();
    for (const h of history) counts.set(h.client, (counts.get(h.client) ?? 0) + 1);
    const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (top && top[1] >= 2 && top[1] / history.length >= 0.8) {
      const c = ctx.clients?.find((x) => x.name === top[0]) ?? { name: top[0] };
      const { project } = projectFor(c);
      return { client: c.name, project, via: "history", evidence: `${top[1]} past charges here were billed to ${c.name}`, confidence: 0.5, autoBill: false };
    }
  }
  return null;
}
