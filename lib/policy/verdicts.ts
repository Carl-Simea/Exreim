/**
 * Per-line verdicts for drawing a receipt: which lines were paid, which were cut and why.
 * Reads the engine's result; decides nothing. Pure, client-safe.
 */
import { round } from "./engine";
import type { Box, Excluded, LineItem, PolicyResult } from "./types";

export type ItemVerdict = {
  index: number;
  label: string;
  price: number;
  box: Box | null;
  verdict: "approved" | "excluded" | "held";
  reason: string;
  kind: Excluded["kind"] | null;
};

export const itemLabel = (li: Pick<LineItem, "name" | "quantity">) => (li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name);

export function itemVerdicts(items: LineItem[], result: PolicyResult): ItemVerdict[] {
  const byItem = new Map<string, Excluded>();
  for (const e of result.excluded) byItem.set(e.item, e);
  const wholeCharge = result.status === "rejected" && !items.some((li) => byItem.has(itemLabel(li)));
  return items.map((li, index) => {
    const label = itemLabel(li);
    const ex = byItem.get(label);
    const base = { index, label, price: li.price, box: li.box ?? null };
    if (ex) return { ...base, verdict: "excluded", reason: ex.reason, kind: ex.kind };
    if (wholeCharge) return { ...base, verdict: "excluded", reason: result.reason, kind: result.excluded[0]?.kind ?? null };
    if (result.status === "flagged") return { ...base, verdict: "held", reason: result.flags[0] ?? "needs review", kind: null };
    return { ...base, verdict: "approved", reason: li.purpose === "work" ? "work item" : result.category ? `${result.category}, within policy` : "within policy", kind: null };
  });
}

/** Money cut that isn't a receipt line (caps, daily totals): shown under the receipt. */
export function chargeLevelCuts(items: LineItem[], result: PolicyResult): Excluded[] {
  const labels = new Set(items.map(itemLabel));
  return result.excluded.filter((e) => !labels.has(e.item) && e.amount > 0).map((e) => ({ ...e, amount: round(e.amount) }));
}
