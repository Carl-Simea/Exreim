// Phase 3 signals: shipping address, recurring purchases, employee role. Plus the gift guard.
// Each one is "not applicable" (left out of the weighted average) when there's no data for it,
// so a missing field never drags a score down.
import { distanceKm, formatMiles, merchantsMatch } from "./geo";
import { categoryWorkScore, cleanDescriptor, resolveMerchantSync } from "./merchant";
import type { MerchantInfo, ScoringConfig, ScoringContext, SignalResult, Transaction } from "./types";

const DAY = 86_400_000;

// ---------- shipping ----------

/** Receipt for this charge says where it was shipped: the office (work) or home (personal). */
export function shippingSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const w = cfg.weights.shipping;
  const t = new Date(tx.timestamp).getTime();
  const r = (ctx.receipts ?? []).find(
    (x) =>
      x.shipTo &&
      (merchantsMatch(x.merchant, m.name) || merchantsMatch(x.merchant, cleanDescriptor(tx.merchant))) &&
      (x.amount == null || Math.abs(x.amount - tx.amount) <= Math.max(0.01, tx.amount * 0.02)) &&
      (!x.timestamp || Math.abs(new Date(x.timestamp).getTime() - t) <= 5 * DAY)
  );
  if (!r?.shipTo || !ctx.office) return { key: "shipping", value: 0, weight: w, applicable: false };
  const km = distanceKm(r.shipTo.lat, r.shipTo.lng, ctx.office.lat, ctx.office.lng);
  if (km <= 0.5 || r.shipTo.label === "office") {
    return { key: "shipping", value: 1, weight: w, note: "shipped to the office", detail: "the order shipped to the office address" };
  }
  const home = r.shipTo.label === "home";
  return {
    key: "shipping",
    value: 0,
    weight: w,
    note: home ? "shipped to your home" : `shipped ${formatMiles(km)} from the office`,
    detail: home ? "it shipped to your home address" : `it shipped ${formatMiles(km)} from the office`,
  };
}

// ---------- recurring ----------

const DECIDED_WORK = new Set(["work", "paid"]);
const DECIDED_PERSONAL = new Set(["personal", "rejected"]);

export type Recurrence = { kind: "subscription" | "repeat"; count: number; everyDays?: number; priorWork: number; priorPersonal: number };

/**
 * Same merchant before, similar amounts. "subscription" = regular interval (weekly..quarterly) and near-identical amounts;
 * "repeat" = 2+ earlier purchases in 120 days in the same price range (the monthly Staples run).
 */
export function detectRecurrence(tx: Transaction, ctx: ScoringContext, m: MerchantInfo): Recurrence | null {
  const t = new Date(tx.timestamp).getTime();
  const prior = (ctx.charges ?? [])
    .filter((c) => c.id !== tx.id && new Date(c.timestamp).getTime() < t && new Date(c.timestamp).getTime() > t - 120 * DAY)
    .filter((c) => {
      const pm = resolveMerchantSync(c.merchant, c.category);
      return pm.name === m.name || merchantsMatch(pm.name, m.name);
    })
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  if (prior.length < 2) return null;

  const amounts = [...prior.map((c) => c.amount), tx.amount];
  const med = [...amounts].sort((a, b) => a - b)[Math.floor(amounts.length / 2)];
  const sameRange = amounts.every((a) => Math.abs(a - med) <= med * 0.5);
  if (!sameRange) return null;

  const times = [...prior.map((c) => new Date(c.timestamp).getTime()), t];
  const gaps = times.slice(1).map((x, i) => (x - times[i]) / DAY);
  const meanGap = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((s, g) => s + (g - meanGap) ** 2, 0) / gaps.length);
  const tight = amounts.every((a) => Math.abs(a - med) <= Math.max(1, med * 0.05));
  const regular = meanGap >= 6 && meanGap <= 95 && sd <= Math.max(3, meanGap * 0.2);

  const priorWork = prior.filter((c) => DECIDED_WORK.has(c.status)).length;
  const priorPersonal = prior.filter((c) => DECIDED_PERSONAL.has(c.status)).length;
  return { kind: tight && regular ? "subscription" : "repeat", count: prior.length, everyDays: regular ? Math.round(meanGap) : undefined, priorWork, priorPersonal };
}

export function recurringSignal(tx: Transaction, ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const w = cfg.weights.recurring;
  const r = detectRecurrence(tx, ctx, m);
  if (!r) return { key: "recurring", value: 0, weight: w, applicable: false };
  const cadence = r.everyDays ? (r.everyDays <= 8 ? "weekly" : r.everyDays <= 35 ? "monthly" : `every ~${r.everyDays} days`) : null;
  const what = r.kind === "subscription" ? `a ${cadence ?? "regular"} ${m.name} charge` : `your ${ordinal(r.count + 1)} ${m.name} purchase in 4 months`;

  // earlier decisions at this merchant are the best evidence; otherwise lean on what kind of merchant it is
  const decided = r.priorWork + r.priorPersonal;
  let value: number;
  if (decided > 0) value = r.priorWork / decided;
  else {
    const base = categoryWorkScore(m.category);
    value = base >= 0.7 ? 1 : base <= 0.2 ? 0 : 0.5;
  }
  const detail =
    decided > 0
      ? `${what}, and ${r.priorWork} of the last ${decided} were approved as work`
      : value >= 0.7
        ? `${what}, like a business tool`
        : value <= 0.3
          ? `${what}, like a personal subscription`
          : what;
  return { key: "recurring", value, weight: w, note: what, detail };
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ---------- role ----------

type RoleRule = { re: RegExp; label: string; cats: Partial<Record<string, number>> };

// Only categories where the role changes the answer; everything else is left to merchant type.
const ROLE_RULES: RoleRule[] = [
  {
    re: /\b(account exec\w*|account manager|sales\w*|business development|bdr|sdr|customer success|partnerships?|solutions? (engineer|consultant))\b/i,
    label: "client-facing roles",
    cats: { restaurant: 0.85, coffee: 0.7, bars: 0.6, "fast food": 0.5, rideshare: 0.8, taxi: 0.8, hotel: 1, airline: 1, entertainment: 0.5, events: 0.8 },
  },
  {
    re: /\b(office manager|operations|ops manager|executive assistant|admin|workplace|facilities|people ops|office coordinator)\b/i,
    label: "office and operations roles",
    cats: { "office supplies": 1, marketplace: 0.85, groceries: 0.6, shipping: 1, "food delivery": 0.6, retail: 0.5, coffee: 0.6 },
  },
  {
    re: /\b(engineer|engineering|developer|devops|sre|infrastructure|platform|data scientist|ml)\b/i,
    label: "engineers",
    cats: { software: 1, conference: 1, marketplace: 0.5, "office supplies": 0.8 },
  },
  {
    re: /\b(designer|design|product manager|pm|researcher)\b/i,
    label: "product and design roles",
    cats: { software: 1, conference: 1, "office supplies": 0.85, marketplace: 0.5 },
  },
  {
    re: /\b(ceo|cto|cfo|coo|founder|vp|vice president|director|head of)\b/i,
    label: "leadership",
    cats: { restaurant: 0.75, airline: 1, hotel: 1, rideshare: 0.8, events: 0.7 },
  },
];

export function roleSignal(ctx: ScoringContext, m: MerchantInfo, cfg: ScoringConfig): SignalResult {
  const w = cfg.weights.role;
  const role = ctx.role?.trim();
  if (!role) return { key: "role", value: 0, weight: w, applicable: false };
  for (const rule of ROLE_RULES) {
    if (!rule.re.test(role)) continue;
    const v = rule.cats[m.category];
    if (v === undefined) continue;
    const cat = m.category === "marketplace" ? `${m.name} orders` : m.category;
    return {
      key: "role",
      value: v,
      weight: w,
      note: `${role}: ${cat}`,
      detail: `${cat} ${cat.endsWith("s") ? "are" : "is"} ${v >= 0.7 ? "a normal expense" : "sometimes work"} for ${rule.label}`,
    };
  }
  return { key: "role", value: 0, weight: w, applicable: false };
}

// ---------- evidence guard ----------

/**
 * Merchant type and role are priors ("hotels are usually work"), not evidence about this charge, and a receipt
 * proves the amount, not the purpose. Auto-approving needs at least one fact about *this* charge:
 * a meeting with a place, a confirmed work trip, near the office in work hours, shipped to the office,
 * the employee's own past answers, or earlier decisions on the same repeat purchase.
 */
export function hasDirectEvidence(breakdown: SignalResult[], learned?: "work" | "personal"): boolean {
  if (learned === "work") return true;
  const v = (k: SignalResult["key"]) => {
    const s = breakdown.find((x) => x.key === k);
    return s && s.applicable !== false ? s.value : 0;
  };
  const cal = breakdown.find((x) => x.key === "calendar");
  // a flight on the calendar says where you were, not why: vacations have flights too
  const calendarFact = v("calendar") >= 0.6 && !/\b(flight|fly|train to|amtrak)\b/i.test(cal?.ref ?? "");
  const rec = breakdown.find((x) => x.key === "recurring");
  return (
    calendarFact ||
    v("trip") >= 0.99 ||
    v("office") >= 0.5 ||
    v("shipping") >= 0.99 ||
    (breakdown.find((x) => x.key === "receipt")?.items ?? 0) >= 0.6 ||
    // one Y is a hint, two agreeing answers are a pattern
    (v("feedback") >= 0.7 && !/\bonce before\b/.test(breakdown.find((x) => x.key === "feedback")?.detail ?? "")) ||
    (v("recurring") >= 0.7 && /approved as work/.test(rec?.detail ?? ""))
  );
}

// ---------- gift guard ----------

export const GIFT_LIKE = new Set(["gifts", "retail", "clothing", "beauty", "alcohol", "gaming"]);

/**
 * Souvenirs bought on a trip (or near a meeting) look like work by time and place, but nobody should
 * auto-approve popcorn tins. If the only reason it's "work" is where/when it happened, cap it at unsure.
 */
/** The receipt itself says it's mostly personal stuff: never auto-approve, whatever else matched. */
export function personalBasket(breakdown: SignalResult[]): boolean {
  const items = breakdown.find((x) => x.key === "receipt")?.items;
  return items != null && items < 0.5;
}

export function giftGuard(m: MerchantInfo, breakdown: SignalResult[]): string | null {
  if (!GIFT_LIKE.has(m.category)) return null;
  const by = (k: SignalResult["key"]) => breakdown.find((s) => s.key === k);
  const placeTime = (by("trip")?.value ?? 0) > 0 || (by("calendar")?.value ?? 0) > 0;
  if (!placeTime) return null;
  const tripNote = by("trip")?.detail?.replace(/^during your /, "");
  return tripNote ? `bought during your ${tripNote}` : "bought near a work meeting";
}
