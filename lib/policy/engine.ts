/**
 * Pure policy engine: no I/O, safe to import in client components and tests.
 *
 *   evaluate(tx, lineItems, rules, ctx) -> PolicyResult
 *
 * Order: category -> weekend -> banned merchant -> line items (banned / personal)
 *        -> category cap (or city per diem) -> daily total -> trip total -> market fairness -> receipt check
 */
import { usd } from "@/lib/format";
import { PARTIAL_DAY_RATE, PER_DIEM, cityAt } from "./cities";
import type {
  CategoryRule,
  Excluded,
  Fairness,
  ItemRule,
  LineItem,
  PolicyContext,
  PolicyResult,
  PolicyRules,
  PolicyStatus,
  PolicyTx,
} from "./types";

export const round = (n: number) => Math.round(n * 100) / 100;
// every amount as real money, $1,234.56 (team standard). lib/format is pure, still client-safe.
export { usd };
const money = usd;

/** Whole-word match, tolerant of plurals: "beer" hits "Beers", "gin" misses "ginger". */
export function hits(text: string, keyword: string): boolean {
  const k = keyword.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\s_-]+/g, "[\\s_-]+");
  if (!k) return false;
  return new RegExp(`(^|[^a-z0-9])${k}(s|es)?([^a-z0-9]|$)`, "i").test(text);
}

const firstHit = (text: string, rules: ItemRule[]) => rules.find((r) => r.keywords.some((k) => hits(text, k)));

/** Category with the most keyword hits on merchant + card category. Card category exact match wins ties. */
export function matchCategory(tx: Pick<PolicyTx, "merchant" | "category">, rules: PolicyRules): CategoryRule | null {
  const cat = (tx.category ?? "").toLowerCase().replace(/_/g, " ").trim();
  const hay = `${tx.merchant ?? ""} ${cat}`;
  let best: CategoryRule | null = null;
  let bestScore = 0;
  for (const c of rules.categories) {
    const words = [c.name, ...c.keywords];
    let score = words.filter((k) => hits(hay, k)).length;
    if (cat && words.some((k) => k.toLowerCase() === cat)) score += 3;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** 0 = Sunday .. 6 = Saturday, in the given timezone. */
export function weekdayIn(iso: string, tz = "America/New_York"): number {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(new Date(iso));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

/** YYYY-MM-DD in the given timezone. */
export function localDay(iso: string, tz = "America/New_York"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function itemLabel(li: LineItem): string {
  return li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name;
}

export function evaluate(
  tx: PolicyTx,
  lineItems: LineItem[] | undefined,
  rules: PolicyRules,
  ctx: PolicyContext = {},
): PolicyResult {
  const items = lineItems ?? [];
  const amount = round(Math.max(0, tx.amount));
  const excluded: Excluded[] = [];
  const flags: string[] = [];
  let approved = amount;
  let perDiemCity: PolicyResult["perDiemCity"] = null;

  const city = ctx.city !== undefined ? ctx.city : cityAt(tx.lat, tx.lng);
  const onTrip = ctx.onTrip ?? Boolean(city && ctx.homeCity && city !== ctx.homeCity);
  const tripCity = ctx.tripCity ?? (onTrip ? city : null);

  const done = (status: PolicyStatus, category: string | null): PolicyResult =>
    finish({ tx, amount, approved, excluded, flags, status, category, perDiemCity, needsReceipt: needsReceiptFlag, fairness: fairnessOut });
  let fairnessOut: Fairness | null = null;
  let needsReceiptFlag = false;

  const reject = (item: string, reason: string, kind: Excluded["kind"], category: string | null) => {
    excluded.push({ item, reason, amount: approved, kind });
    approved = 0;
    return done("rejected", category);
  };

  // 1. category
  const category = matchCategory(tx, rules);
  if (!category) {
    const what = tx.category ? tx.category.replace(/_/g, " ") : tx.merchant;
    if (rules.uncategorized === "reject") return reject(tx.merchant, `${what} isn't a covered expense type`, "category", null);
    if (rules.uncategorized === "flag") flags.push(`${what} isn't in the policy, needs review`);
  }
  const catName = category?.name ?? null;

  // 2. weekend
  if (tx.timestamp && rules.weekend !== "allow") {
    const dow = weekdayIn(tx.timestamp, ctx.timezone);
    const waived = rules.weekendOkOnTrips && onTrip;
    if ((dow === 0 || dow === 6) && !waived) {
      if (rules.weekend === "reject") return reject(tx.merchant, "weekend charges aren't reimbursed", "weekend", catName);
      flags.push("Weekend charge, needs review");
    }
  }

  // 3. banned merchant (no receipt to split): reject outright
  if (items.length === 0) {
    const banned = firstHit(tx.merchant, rules.exclusions);
    if (banned) return reject(tx.merchant, `looks like a ${banned.label} purchase, never reimbursed`, "merchant", catName);
  }

  // 4. line items: drop banned + personal, spread tax/tip proportionally
  if (items.length > 0) {
    const itemSum = items.reduce((s, li) => s + li.price, 0);
    const scale = itemSum > 0 ? amount / itemSum : 1;
    for (const li of items) {
      const banned = firstHit(li.name, rules.exclusions);
      const personalRule = li.purpose === "work" ? undefined : firstHit(li.name, rules.personalItems);
      const personal = li.purpose === "personal" || Boolean(personalRule);
      if (!banned && !personal) continue;
      const cut = round(Math.min(approved, li.price * scale));
      approved = round(approved - cut);
      excluded.push(
        banned
          ? { item: itemLabel(li), reason: `${banned.label} ${/[^s]s$/.test(banned.label) ? "are" : "is"} never reimbursed`, amount: cut, kind: "banned" }
          : { item: itemLabel(li), reason: personalRule ? `personal item (${personalRule.label})` : "personal item", amount: cut, kind: "personal" },
      );
    }
  }

  // 5. category cap, or city per diem when travelling
  if (category) {
    const cap = categoryCap(category, rules, ctx, tx, onTrip, tripCity);
    if (cap) {
      if (cap.perDiemCity) perDiemCity = cap.perDiemCity;
      applyCap(cap.value, cap.reason);
    }
  }

  // 6. daily total
  if (rules.dailyTotal != null) {
    applyCap(rules.dailyTotal - (ctx.spentToday ?? 0), `daily max ${money(rules.dailyTotal)}`);
  }

  // 7. trip total
  if (rules.tripTotal != null && onTrip) {
    applyCap(rules.tripTotal - (ctx.tripSpent ?? 0), `trip max ${money(rules.tripTotal)}`);
  }

  // 8. market fairness (hotels, flights): code compares the paid unit price to the market price
  let fairness: Fairness | null = null;
  if (category?.market && ctx.market && ctx.market.kind === category.market && ctx.market.perUnit > 0) {
    const units = Math.max(1, ctx.market.units);
    const paidPerUnit = round(amount / units);
    const pct = Math.round(((paidPerUnit - ctx.market.perUnit) / ctx.market.perUnit) * 100);
    const high = rules.marketCheckPct != null && pct > rules.marketCheckPct;
    fairness = { kind: ctx.market.kind, paidPerUnit, marketPerUnit: round(ctx.market.perUnit), pct, verdict: high ? "high" : "fair", source: ctx.market.source, label: ctx.market.label };
    fairnessOut = fairness;
    if (high) flags.push(`${pct}% above the ${ctx.market.label} market rate (${usd(ctx.market.perUnit)}${ctx.market.kind === "hotel" ? "/night" : ""})`);
  }

  // 9. receipts
  if (rules.receiptRequiredOver != null && amount > rules.receiptRequiredOver && items.length === 0 && !ctx.hasReceipt) {
    needsReceiptFlag = true;
    flags.push(`Receipt required over ${money(rules.receiptRequiredOver)}`);
  }

  if (approved <= 0) return done("rejected", catName);
  if (flags.length) return done("flagged", catName);
  return done(approved < amount ? "partial" : "approved", catName);

  function applyCap(rawCap: number, reason: string) {
    const cap = round(Math.max(0, rawCap));
    if (approved > cap) {
      excluded.push({ item: `${usd(approved - cap)} over limit`, reason, amount: round(approved - cap), kind: "cap" });
      approved = cap;
    }
  }
}

function categoryCap(
  c: CategoryRule,
  rules: PolicyRules,
  ctx: PolicyContext,
  tx: PolicyTx,
  onTrip: boolean,
  tripCity: PolicyContext["tripCity"],
): { value: number; reason: string; perDiemCity?: PolicyResult["perDiemCity"] } | null {
  const spentCat = ctx.spentTodayByCategory?.[c.name] ?? tx.spentTodayInCategory ?? 0;
  const nights = Math.max(1, tx.nights ?? ctx.tripNights ?? 1);

  if (rules.perDiem && onTrip && tripCity && c.perDiem) {
    const live = ctx.perDiemRates?.[tripCity];
    const pd = { label: PER_DIEM[tripCity].label, lodging: live?.lodging ?? PER_DIEM[tripCity].lodging, meals: live?.meals ?? PER_DIEM[tripCity].meals };
    if (c.perDiem === "meals") {
      const partial = ctx.tripDay && ctx.tripDay !== "middle";
      const rate = round(pd.meals * (partial ? PARTIAL_DAY_RATE : 1));
      return {
        value: rate - spentCat,
        reason: `${pd.label} meals per diem ${usd(rate)}/day${partial ? " (75% on travel days)" : ""}`,
        perDiemCity: tripCity,
      };
    }
    return {
      value: pd.lodging * nights,
      reason: `${pd.label} lodging per diem ${money(pd.lodging)}/night${nights > 1 ? ` × ${nights} nights` : ""}`,
      perDiemCity: tripCity,
    };
  }

  if (c.limit == null) return null;
  if (c.limitType === "per_day") return { value: c.limit - spentCat, reason: `${c.name} capped at ${money(c.limit)}/day` };
  if (c.limitType === "per_night") {
    return { value: c.limit * nights, reason: `${c.name} capped at ${money(c.limit)}/night${nights > 1 ? ` × ${nights} nights` : ""}` };
  }
  return { value: c.limit, reason: `${c.name} capped at ${money(c.limit)} per purchase` };
}

function finish(a: {
  tx: PolicyTx;
  amount: number;
  approved: number;
  excluded: Excluded[];
  flags: string[];
  status: PolicyStatus;
  category: string | null;
  perDiemCity: PolicyResult["perDiemCity"];
  needsReceipt: boolean;
  fairness: Fairness | null;
}): PolicyResult {
  const approvedAmount = round(Math.max(0, a.approved));
  const allowed = a.status === "approved" || a.status === "partial";
  const why = a.excluded.map((e) => `${e.item} (${e.reason})`).join(", ");
  // short, specific, SMS/UI-ready: "2× Beer: alcohol is never reimbursed; meals capped at $75/day"
  const short = a.excluded.map((e) => (e.kind === "cap" || e.kind === "category" || e.kind === "weekend" || e.kind === "merchant" ? e.reason : `${e.item}: ${e.reason}`)).join("; ");
  let reason: string;
  let message: string;
  switch (a.status) {
    case "approved":
      reason = "within policy";
      message = `${usd(approvedAmount)} approved in full.`;
      break;
    case "partial":
      reason = short;
      message = `${usd(approvedAmount)} of ${usd(a.amount)} approved. Excluded: ${why}.`;
      break;
    case "flagged":
      reason = a.flags.join("; ");
      message = `Held for review: ${a.flags.join("; ")}. Would pay ${usd(approvedAmount)}${why ? ` after excluding ${why}` : ""}.`;
      break;
    default:
      reason = short || "not covered by policy";
      message = `Rejected: ${a.excluded.map((e) => `${e.item} (${e.reason})`).join(", ") || reason}.`;
  }
  return {
    status: a.status,
    allowed,
    amount: a.amount,
    approvedAmount,
    excluded: a.excluded,
    flags: a.flags,
    needsReceipt: a.needsReceipt,
    category: a.category,
    perDiemCity: a.perDiemCity,
    fairness: a.fairness,
    reason,
    message,
  };
}
