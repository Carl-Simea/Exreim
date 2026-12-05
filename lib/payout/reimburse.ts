// "This is a work expense, pay it back." Used by /api/charge (scored work) and /api/sms (Y, receipts).
//
//   start ──needs receipt?──yes──> text "snap a photo" ──MMS──> parseReceipt ──┐
//     │                                                                       │
//     no ─────────────────────────────────────────────────────────────────────┴─> checkPolicy
//        -> $0 approved: rejected + "not covered" text (ledger row, no money)
//        -> payout(approvedAmount) -> paid / needs manager / failed texts
import type { LineItem, PolicyResult, PolicyTx } from "@/lib/policy/types";
import type { ReceiptResult } from "@/lib/policy/receipt";
import type { Employee, Transaction } from "@/lib/types";
import { sendSms } from "@/lib/notify/sms";
import { texts } from "@/lib/notify/messages";
import { deps } from "./deps";
import { event, isDuplicateKey, ledger, newPayoutId, type PolicySnapshot } from "./ledger";
import { payout, type PayoutResult } from "./index";
import { handlePayoutResult } from "./outcomes";
import { mark } from "./timing";
import { demoReceipt, isDemo } from "./demo";

async function readReceipt(mediaUrl: string): Promise<ReceiptResult> {
  try {
    const media = await deps.fetchMedia(mediaUrl);
    if (!media.mimeType.startsWith("image/")) throw new Error(`not an image: ${media.mimeType}`);
    return await deps.parseReceipt(media.data, media.mimeType);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** used when the active policy doesn't set receiptRequiredOver */
export const RECEIPT_OVER = 75;

// Places that sell both reimbursable and non-reimbursable things on one bill
// (food + alcohol, office supplies + groceries...). These always need a receipt.
export const MIXED_PURCHASE =
  /\b(bars?|pubs?|tavern|brewery|brewing|taproom|restaurants?|dining|grill|bistro|steakhouse|diner|grocery|grocer|supermarket|market|target|walmart|costco|pharmacy|cvs|walgreens|convenience|liquor|wine)\b/i;

export type ReceiptRequest = {
  transactionId: string;
  employeeId: string;
  phone: string;
  why: "over_limit" | "mixed";
  status: "waiting" | "processing" | "done";
  createdAt: string;
  updatedAt: string;
};

/** Line items we already know for a charge (e.g. sent by checkout), so no photo is needed. */
export type KnownItems = { transactionId: string; items: LineItem[]; source: "checkout"; createdAt: string };

async function knownItems() {
  const col = (await deps.db()).collection<KnownItems>("line_items");
  await col.createIndex({ transactionId: 1 }, { unique: true }).catch(() => null);
  return col;
}

export async function saveKnownItems(transactionId: string, items: LineItem[]) {
  if (!items.length) return;
  await (await knownItems()).updateOne(
    { transactionId },
    { $set: { items, source: "checkout" }, $setOnInsert: { createdAt: deps.now().toISOString() } },
    { upsert: true },
  );
}

export type ReimburseOutcome =
  | { outcome: "receipt_requested"; why: ReceiptRequest["why"] }
  | { outcome: "rejected"; policy: PolicySnapshot }
  | { outcome: "duplicate" }
  | { outcome: PayoutResult["status"]; payout: PayoutResult; policy: PolicySnapshot };

type Emp = Pick<Employee, "id" | "name" | "phone"> & { managerPhone?: string };

export function receiptReason(
  tx: Pick<Transaction, "amount" | "merchant" | "category">,
  pre?: Pick<PolicyResult, "needsReceipt">,
  receiptOver: number | null = RECEIPT_OVER,
): ReceiptRequest["why"] | null {
  if (pre?.needsReceipt || (receiptOver != null && tx.amount > receiptOver)) return "over_limit";
  if (MIXED_PURCHASE.test(`${tx.merchant} ${tx.category}`)) return "mixed";
  return null;
}

export const policyTx = (tx: Transaction): PolicyTx => ({
  id: tx.id,
  employeeId: tx.employeeId,
  amount: tx.amount,
  merchant: tx.merchant,
  category: tx.category,
  timestamp: tx.timestamp,
  lat: tx.lat,
  lng: tx.lng,
});

async function receiptRequests() {
  const col = (await deps.db()).collection<ReceiptRequest>("receipt_requests");
  await col.createIndex({ transactionId: 1 }, { unique: true }).catch(() => null);
  return col;
}

export async function waitingReceiptFor(employeeId: string) {
  return (await receiptRequests()).findOne({ employeeId, status: "waiting" }, { sort: { createdAt: -1 } });
}

/** Entry point once we know it's work. Asks for a receipt when policy needs one, else settles now. */
export async function startReimbursement(tx: Transaction, employee: Emp): Promise<ReimburseOutcome> {
  // itemized already (checkout sent the cart): that is the receipt
  const known = await (await knownItems()).findOne({ transactionId: tx.id });
  if (known?.items.length) return settle(tx, employee, known.items, true);

  const [pre, rules] = await Promise.all([deps.checkPolicy(policyTx(tx)), deps.getActiveRules()]);
  const why = receiptReason(tx, pre, rules.receiptRequiredOver ?? RECEIPT_OVER);
  if (why) {
    const now = deps.now().toISOString();
    try {
      await (await receiptRequests()).insertOne({
        transactionId: tx.id,
        employeeId: employee.id,
        phone: employee.phone,
        why,
        status: "waiting",
        createdAt: now,
        updatedAt: now,
      });
    } catch (e) {
      if (isDuplicateKey(e)) return { outcome: "duplicate" };
      throw e;
    }
    await sendSms(employee.phone, texts.askReceipt(tx.amount, tx.merchant));
    await mark(tx.id, "receipt_requested");
    return { outcome: "receipt_requested", why };
  }
  return settle(tx, employee, [], false, pre);
}

export type ReceiptOutcome =
  | ReimburseOutcome
  | { outcome: "no_receipt_needed" }
  | { outcome: "unreadable"; error: string }
  | { outcome: "mismatch"; receiptTotal: number };

/** Employee texted a photo. Parse it with agent D's vision parser and settle with line items. */
export async function handleReceiptImage(employee: Emp, mediaUrl: string): Promise<ReceiptOutcome> {
  const reqs = await receiptRequests();
  const waiting = await waitingReceiptFor(employee.id);
  if (!waiting) {
    await sendSms(employee.phone, texts.noReceiptNeeded());
    return { outcome: "no_receipt_needed" };
  }
  // claim it so two MMS in a row don't both settle
  const claimed = await reqs.findOneAndUpdate(
    { transactionId: waiting.transactionId, status: "waiting" },
    { $set: { status: "processing", updatedAt: deps.now().toISOString() } },
    { returnDocument: "after" },
  );
  if (!claimed) return { outcome: "duplicate" };
  await mark(claimed.transactionId, "receipt_received");
  const release = () =>
    reqs.updateOne({ transactionId: claimed.transactionId }, { $set: { status: "waiting", updatedAt: deps.now().toISOString() } });

  const tx = await (await deps.collections()).transactions.findOne({ id: claimed.transactionId });
  if (!tx) {
    await reqs.updateOne({ transactionId: claimed.transactionId }, { $set: { status: "done" } });
    return { outcome: "no_receipt_needed" };
  }

  const parsed = isDemo()
    ? // no download, no vision call: the receipt matches the charge so the demo can't stall
      { ok: true as const, receipt: demoReceipt(tx), source: "mock" as const, warnings: ["DEMO_MODE: sample receipt matching the charge"] }
    : await readReceipt(mediaUrl);
  if (!parsed.ok) {
    await release();
    await sendSms(employee.phone, texts.unreadableReceipt());
    return { outcome: "unreadable", error: parsed.error };
  }

  // Card totals include tip, receipts sometimes don't. Only reject a clearly different bill.
  const total = parsed.receipt.total;
  if (total != null && Math.abs(total - tx.amount) > Math.max(2, tx.amount * 0.3)) {
    await release();
    await sendSms(employee.phone, texts.receiptMismatch(total, tx.amount, tx.merchant));
    return { outcome: "mismatch", receiptTotal: total };
  }

  const out = await settle(tx, employee, parsed.receipt.items, true);
  await reqs.updateOne({ transactionId: tx.id }, { $set: { status: "done", updatedAt: deps.now().toISOString() } });
  return out;
}

/** Policy -> ledger -> money -> text. */
export async function settle(
  tx: Transaction,
  employee: Emp,
  items: LineItem[],
  withReceipt: boolean,
  precomputed?: PolicyResult,
): Promise<ReimburseOutcome> {
  // agent D's engine: exclusions, caps, per diem, daily/trip totals from paid history. Plain code, no model.
  const result = precomputed ?? (await deps.checkPolicy(policyTx(tx), items));
  // after a receipt arrives, "needs a receipt" is no longer a reason to hold it
  const flags = (result.flags ?? []).filter((f) => !(withReceipt && /receipt/i.test(f)));
  await mark(tx.id, "policy_checked");

  const policy: PolicySnapshot = {
    requestedAmount: tx.amount,
    approvedAmount: result.approvedAmount,
    excluded: result.excluded,
    category: result.category,
    message: result.message,
    receipt: withReceipt,
    status: result.status,
    flags,
  };
  const reason = `${result.category ?? tx.category} at ${tx.merchant}`;

  // money moves only when the policy says so: allowed === true. A "flagged" result whose only flags were
  // about the receipt (now attached) counts as allowed; any other not-allowed result goes to a manager.
  const allowed = result.allowed === true || (result.status === "flagged" && flags.length === 0 && withReceipt);
  if (result.approvedAmount <= 0 || result.status === "rejected") {
    // still goes in the ledger, so every decision about money is auditable
    const now = deps.now().toISOString();
    try {
      await (await ledger()).insertOne({
        id: newPayoutId(),
        idempotencyKey: `tx:${tx.id}`,
        employeeId: employee.id,
        transactionId: tx.id,
        amount: 0,
        reason: `${reason}: not covered`,
        policy,
        status: "rejected",
        createdAt: now,
        updatedAt: now,
        history: [event("rejected", `policy approved $0: ${result.message}`)],
      });
    } catch (e) {
      if (isDuplicateKey(e)) return { outcome: "duplicate" };
      throw e;
    }
    await (await deps.collections()).transactions.updateOne({ id: tx.id }, { $set: { status: "rejected" } });
    await sendSms(employee.phone, texts.notCovered(tx.amount, tx.merchant, result.excluded));
    return { outcome: "rejected", policy };
  }

  // the amount comes from checkPolicy (plain code); no model output ever sets it
  const res = await payout(employee.id, result.approvedAmount, {
    transactionId: tx.id,
    reason: `${reason}: ${result.message}`,
    policy,
    ...(flags.length || !allowed
      ? { requireApproval: flags.join("; ") || `policy did not allow auto-pay (${result.status}): ${result.reason}` }
      : {}),
  });
  if (res.duplicate) return { outcome: "duplicate" };
  await handlePayoutResult(res, tx, employee);
  return { outcome: res.status, payout: res, policy };
}
