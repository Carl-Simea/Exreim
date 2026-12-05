/**
 * checkPolicy: the entry point other agents call.
 *
 *   // sync, you pass rules (and optionally running context)
 *   checkPolicy(tx, lineItems, rules, ctx?) -> PolicyResult
 *
 *   // async, loads the active policy + this employee's recent charges from Mongo
 *   await checkPolicy(tx)            -> PolicyResult
 *   await checkPolicy(tx, lineItems) -> PolicyResult   (e.g. after parseReceipt)
 *
 * PolicyResult has `allowed` (pay now?), `approvedAmount`, `reason` (SMS-ready),
 * `status` ("approved" | "partial" | "flagged" | "rejected"), `needsReceipt`, `excluded`, `flags`.
 * $54 dinner with 2 beers ($12) => approvedAmount 42, excluded [{ item: "2× Beer", reason: "alcohol is never reimbursed" }]
 *
 * Server-only (the async path touches Mongo). Client components import ./engine instead.
 */
import { cityFromName } from "./cities";
import { evaluate } from "./engine";
import { runLedger, type EmployeeInfo, type LedgerTx } from "./ledger";
import { getActiveRules } from "./store";
import type { LineItem, PolicyContext, PolicyResult, PolicyRules, PolicyTx } from "./types";

export { evaluate, matchCategory } from "./engine";

export function checkPolicy(tx: PolicyTx, lineItems: LineItem[] | undefined, rules: PolicyRules, ctx?: PolicyContext): PolicyResult;
export function checkPolicy(tx: PolicyTx, lineItems?: LineItem[]): Promise<PolicyResult>;
export function checkPolicy(
  tx: PolicyTx,
  lineItems?: LineItem[],
  rules?: PolicyRules,
  ctx?: PolicyContext,
): PolicyResult | Promise<PolicyResult> {
  if (rules) return evaluate(tx, lineItems, rules, ctx);
  return checkLive(tx, lineItems);
}

const HISTORY_DAYS = 14;

/** Active rules + the employee's last 2 weeks, so daily/trip totals and per diem work on live charges. */
async function checkLive(tx: PolicyTx, lineItems?: LineItem[]): Promise<PolicyResult> {
  const rules = await getActiveRules();
  if (!process.env.MONGODB_URI || !tx.employeeId) return evaluate(tx, lineItems, rules);

  try {
    const { collections } = await import("@/lib/db");
    const c = await collections();
    const now = tx.timestamp ? Date.parse(tx.timestamp) : Date.now();
    const since = new Date(now - HISTORY_DAYS * 86_400_000).toISOString();
    const [employee, history] = await Promise.all([
      c.employees.findOne({ id: tx.employeeId }),
      c.transactions
        .find({ employeeId: tx.employeeId, timestamp: { $gte: since } })
        .sort({ timestamp: 1 })
        .limit(500)
        .toArray(),
    ]);
    const emp: EmployeeInfo = {
      homeCity: cityFromName(employee?.office?.city) ?? "nyc",
      timezone: employee?.timezone ?? "America/New_York",
    };
    const self: LedgerTx = {
      ...tx,
      id: tx.id ?? "__current__",
      employeeId: tx.employeeId,
      timestamp: tx.timestamp ?? new Date(now).toISOString(),
    };
    // Only charges that were actually paid count toward today's / the trip's totals.
    const paid = new Set(history.filter((h) => h.status === "paid").map((h) => h.id));
    const others = history.filter((h) => h.id !== self.id);
    const rows = runLedger([...others, self], {
      rules,
      employees: { [self.employeeId]: emp },
      include: (t) => t.id === self.id || paid.has(t.id),
      itemsFor: (t) => (t.id === self.id ? lineItems : undefined),
    });
    const mine = rows.find((r) => r.tx.id === self.id);
    return mine?.result ?? evaluate(tx, lineItems, rules);
  } catch (e) {
    console.error("[policy] live context failed, checking without history", e);
    return evaluate(tx, lineItems, rules);
  }
}
