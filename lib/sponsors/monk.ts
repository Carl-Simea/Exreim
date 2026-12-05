// Monk (monk.com): AI accounts receivable / payable automation for finance ops.
// Two flows:
//  - AP: every reimbursement we pay is exported as a payable record (`exportToMonk`).
//  - AR: when the charge was for a client, we raise a rebill invoice to that client
//    (`createRebillInvoice`): "paid Maya $86 -> invoice Northwind $86". Money out, money back in.
//
// Monk doesn't publish a public write API we could verify (their MCP server is read-only), so:
//  - live: set MONK_API_KEY plus the full endpoints your Monk workspace gives you:
//    MONK_EXPORT_URL (AP records) and MONK_AR_INVOICE_URL (AR invoices). We POST JSON with
//    `Authorization: Bearer` and `Idempotency-Key`, retrying 429/5xx with backoff.
//  - mock (default, no keys): the exact same payloads are validated and stored in Mongo
//    (`monk_exports`, `monk_invoices`), so the dashboard shows what would have synced.
import { z } from "zod";
import { deps } from "@/lib/payout/deps";
import { isDemo } from "@/lib/payout/demo";

export const MONK_SPONSOR = {
  name: "Monk",
  badge: "Powered by Monk",
  url: "https://monk.com",
  use: "Client-billable expenses become AR rebill invoices; every payout syncs as a payable",
} as const;

export const MonkRecord = z.object({
  externalId: z.string().min(1), // our payout id, stable across retries
  type: z.literal("expense_reimbursement"),
  direction: z.literal("payable"), // money owed to (and paid to) the employee
  status: z.literal("paid"),
  counterparty: z.object({ id: z.string(), name: z.string(), phone: z.string().optional() }),
  amount: z.number().positive(),
  requestedAmount: z.number().nonnegative(),
  currency: z.literal("USD"),
  category: z.string(),
  merchant: z.string(),
  memo: z.string().max(500),
  lines: z.array(z.object({ description: z.string(), amount: z.number(), reimbursable: z.boolean() })),
  payment: z.object({ rail: z.string(), reference: z.string().optional(), paidAt: z.string() }),
  transactionId: z.string().optional(),
  approvedBy: z.string().optional(),
  source: z.literal("instant-reimbursement-agent"),
});
export type MonkRecord = z.infer<typeof MonkRecord>;

const MonkResponse = z.object({ id: z.string().optional(), recordId: z.string().optional() }).passthrough();

export type MonkExport = { status: "exported" | "mocked" | "failed"; recordId?: string; error?: string; at: string };

export const monkIsMocked = () => isDemo() || !process.env.MONK_EXPORT_URL || !process.env.MONK_API_KEY;

type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
/** tests: swap the HTTP client. pass null to restore. */
export function setMonkFetch(f: Fetch | null) {
  fetchImpl = f;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postLive(url: string, body: unknown, idempotencyKey: string): Promise<string> {
  const f = fetchImpl ?? fetch;
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await f(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.MONK_API_KEY}`,
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const parsed = MonkResponse.safeParse(await res.json().catch(() => ({})));
        return (parsed.success && (parsed.data.id ?? parsed.data.recordId)) || idempotencyKey;
      }
      last = new Error(`monk ${res.status}`);
      if (res.status < 500 && res.status !== 429) break; // client error: retrying won't help
    } catch (e) {
      last = e;
    }
    await sleep(250 * 2 ** attempt);
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Export one paid reimbursement. Never throws: a sync hiccup must not affect the payout. */
export async function exportToMonk(input: MonkRecord): Promise<MonkExport> {
  const at = deps.now().toISOString();
  const parsed = MonkRecord.safeParse(input);
  if (!parsed.success) return { status: "failed", error: `invalid record: ${parsed.error.issues[0]?.message}`, at };
  const record = parsed.data;

  if (monkIsMocked()) {
    try {
      const col = (await deps.db()).collection<MonkRecord & { exportedAt: string }>("monk_exports");
      await col.updateOne({ externalId: record.externalId }, { $set: { ...record, exportedAt: at } }, { upsert: true });
      return { status: "mocked", recordId: `monk_mock_${record.externalId}`, at };
    } catch (e) {
      return { status: "failed", error: e instanceof Error ? e.message : String(e), at };
    }
  }

  try {
    return { status: "exported", recordId: await postLive(process.env.MONK_EXPORT_URL!, record, record.externalId), at };
  } catch (e) {
    console.error("[monk] export failed", e);
    return { status: "failed", error: e instanceof Error ? e.message : String(e), at };
  }
}

// ---------------------------------------------------------------- AR: client rebill invoices

export const MonkInvoice = z.object({
  externalId: z.string().min(1), // `rebill:<payoutId>`, one invoice per payout ever
  type: z.literal("client_rebill"),
  direction: z.literal("receivable"),
  number: z.string().regex(/^RB-\d{8}-[A-Z0-9]{6}$/),
  customer: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  project: z.object({ id: z.string(), name: z.string() }).optional(),
  currency: z.literal("USD"),
  amount: z.number().positive(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  terms: z.literal("net_30"),
  lines: z
    .array(
      z.object({
        description: z.string().min(1).max(300),
        quantity: z.literal(1),
        unitAmount: z.number().positive(),
        amount: z.number().positive(),
        expenseDate: z.string(),
        incurredBy: z.string(),
        receiptAttached: z.boolean(),
      }),
    )
    .min(1),
  memo: z.string().max(500),
  source: z.object({
    payoutId: z.string(),
    transactionId: z.string().optional(),
    tagSource: z.enum(["cognee", "calendar", "manual"]),
    tagEvidence: z.string(),
  }),
}).refine((inv) => Math.abs(inv.lines.reduce((s, l) => s + l.amount, 0) - inv.amount) < 0.005, {
  message: "line items must add up to the invoice amount",
});
export type MonkInvoice = z.infer<typeof MonkInvoice>;

export type MonkInvoiceResult = {
  status: "created" | "mocked" | "failed";
  invoiceId?: string;
  number: string;
  error?: string;
  at: string;
};

export const monkArIsMocked = () => isDemo() || !process.env.MONK_AR_INVOICE_URL || !process.env.MONK_API_KEY;

/** Stable, human-readable invoice number from the payout id: RB-20261202-7F3A9C */
export function rebillNumber(payoutId: string, issued: Date): string {
  const ymd = issued.toISOString().slice(0, 10).replace(/-/g, "");
  const tail = payoutId.replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase().padStart(6, "0");
  return `RB-${ymd}-${tail}`;
}

/** Raise a rebill invoice to the client. Never throws. Same payout twice = same invoice (idempotency key). */
export async function createRebillInvoice(input: MonkInvoice): Promise<MonkInvoiceResult> {
  const at = deps.now().toISOString();
  const parsed = MonkInvoice.safeParse(input);
  if (!parsed.success) {
    return { status: "failed", number: input.number, error: `invalid invoice: ${parsed.error.issues[0]?.message}`, at };
  }
  const inv = parsed.data;

  if (monkArIsMocked()) {
    try {
      const col = (await deps.db()).collection<MonkInvoice & { createdAt: string; monkStatus: string }>("monk_invoices");
      await col.updateOne(
        { externalId: inv.externalId },
        { $set: { ...inv, monkStatus: "open" }, $setOnInsert: { createdAt: at } },
        { upsert: true },
      );
      return { status: "mocked", invoiceId: `inv_mock_${inv.number}`, number: inv.number, at };
    } catch (e) {
      return { status: "failed", number: inv.number, error: e instanceof Error ? e.message : String(e), at };
    }
  }

  try {
    const id = await postLive(process.env.MONK_AR_INVOICE_URL!, inv, inv.externalId);
    return { status: "created", invoiceId: id, number: inv.number, at };
  } catch (e) {
    console.error("[monk] rebill invoice failed", e);
    return { status: "failed", number: inv.number, error: e instanceof Error ? e.message : String(e), at };
  }
}
