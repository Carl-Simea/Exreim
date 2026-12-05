import { isDemo } from "@/lib/payout/demo";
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
 * The async path also pulls live market prices for hotels/flights (Nimble) and snapshots the
 * decision to the Archil time machine. If you use the sync path, call recordDecision() yourself.
 *
 * Server-only (the async path touches Mongo). Client components import ./engine instead.
 */
import { cityFromName } from "./cities";
import { evaluate } from "./engine";
import { runLedger, type EmployeeInfo, type LedgerTx } from "./ledger";
import { getCachedPerDiemRates, marketPrice } from "@/lib/sponsors/nimble";
import { estimateMarket, marketQuery } from "./market";
import { getActivePolicy } from "./store";
import { recordDecision } from "./timemachine";
import type { LineItem, PolicyContext, PolicyResult, PolicyRules, PolicyTx } from "./types";

export { evaluate, matchCategory } from "./engine";
export { recordDecision } from "./timemachine";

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
const MARKET_TIMEOUT_MS = 2500;
const RECORD_TIMEOUT_MS = 1500;

const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/**
 * Active rules + the employee's last 2 weeks (daily/trip totals, per diem), live per diem
 * rates and, for hotels/flights, the live market price via Nimble. The decision is then
 * snapshotted to the Archil time machine. Never throws.
 */
async function checkLive(tx: PolicyTx, lineItems?: LineItem[]): Promise<PolicyResult> {
  const [policy, rates] = await Promise.all([getActivePolicy(), getCachedPerDiemRates().catch(() => null)]);
  // DEMO_MODE: the demo runs on a Saturday; don't send every charge to a manager for the weekend rule
  const rules: PolicyRules = isDemo() ? { ...policy.rules, weekend: "allow" } : policy.rules;
  let ctx: PolicyContext = { perDiemRates: rates?.rates };

  if (process.env.MONGODB_URI && tx.employeeId) {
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
        perDiemRates: rates?.rates,
      });
      const mine = rows.find((r) => r.tx.id === self.id);
      if (mine) ctx = mine.ctx;
    } catch (e) {
      console.error("[policy] live context failed, checking without history", e);
    }
  }

  // hotels / flights: what does the same thing cost right now?
  const q = marketQuery(tx, lineItems, rules, ctx);
  if (q) {
    const est = estimateMarket(q);
    const live = await within(marketPrice(q).then((m) => m.price), MARKET_TIMEOUT_MS, est);
    ctx = { ...ctx, market: live };
  }

  const result = evaluate(tx, lineItems, rules, ctx);
  console.info(`[policy] ${tx.merchant} ${result.status} ${result.approvedAmount}/${tx.amount}: ${result.reason}`);
  await within(
    recordDecision({ tx, items: lineItems ?? null, rules, ctx, result, policy: { updatedAt: policy.updatedAt, source: policy.source, text: policy.text } }),
    RECORD_TIMEOUT_MS,
    null,
  );
  return result;
}
