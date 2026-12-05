import type { CategoryRule, LineItem, PolicyResult, PolicyRules, Transaction } from "./types";

const round = (n: number) => Math.round(n * 100) / 100;
const usd = (n: number) => `$${n.toFixed(2)}`;

/** Whole-word match, tolerant of plurals: "beer" hits "Beers" but "gin" misses "ginger". */
function hits(text: string, keyword: string): boolean {
  const k = keyword.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!k) return false;
  return new RegExp(`(^|[^a-z0-9])${k}(s|es)?([^a-z0-9]|$)`, "i").test(text);
}

/** Pick the policy category with the most keyword hits on merchant + tx category. */
export function matchCategory(tx: Pick<Transaction, "merchant" | "category">, rules: PolicyRules): CategoryRule | null {
  const hay = `${tx.merchant ?? ""} ${tx.category ?? ""}`;
  let best: CategoryRule | null = null;
  let bestScore = 0;
  for (const c of rules.categories) {
    const score = [c.name, ...c.keywords].filter((k) => hits(hay, k)).length;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

function itemLabel(li: LineItem): string {
  return li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name;
}

/**
 * Apply policy to a transaction.
 * 1. Drop line items that hit an exclusion (e.g. alcohol), subtracting their price from the total.
 * 2. Cap what's left at the matched category's limit.
 *
 * $54 dinner with 2 beers ($12) => approvedAmount 42, excluded [{ item: "2× Beer", reason: "alcohol not reimbursable per policy" }]
 */
export function checkPolicy(
  tx: Transaction,
  lineItems: LineItem[],
  rules: PolicyRules,
): PolicyResult & { message: string } {
  const excluded: PolicyResult["excluded"] = [];
  let approved = Math.max(0, tx.amount);

  for (const li of lineItems) {
    const rule = rules.exclusions.find((x) => x.keywords.some((k) => hits(li.name, k)));
    if (!rule) continue;
    approved -= li.price;
    excluded.push({ item: itemLabel(li), reason: `${rule.label} not reimbursable per policy` });
  }
  approved = Math.max(0, round(approved));

  const category = matchCategory(tx, rules);
  if (category && category.limit != null) {
    let cap = category.limit;
    let unit = "per transaction";
    if (category.limitType === "per_day") {
      cap = Math.max(0, category.limit - (tx.spentTodayInCategory ?? 0));
      unit = "/day";
    } else if (category.limitType === "per_night") {
      cap = category.limit * Math.max(1, tx.nights ?? 1);
      unit = "/night";
    }
    cap = round(cap);
    if (approved > cap) {
      excluded.push({
        item: `${usd(approved - cap)} over limit`,
        reason: `${category.name} capped at ${usd(category.limit)}${unit === "per transaction" ? " per transaction" : unit}`,
      });
      approved = cap;
    }
  }

  approved = round(approved);
  return {
    approvedAmount: approved,
    excluded,
    category: category?.name ?? null,
    message: summarize(tx.amount, approved, excluded),
  };
}

function summarize(total: number, approved: number, excluded: PolicyResult["excluded"]): string {
  if (excluded.length === 0) return `${usd(approved)} approved in full.`;
  const why = excluded.map((e) => `${e.item} excluded (${e.reason})`).join("; ");
  return `${usd(approved)} of ${usd(total)} approved. ${why}.`;
}
