// Monk (monk.com): AI accounts receivable / payable automation for finance ops.
// Every reimbursement we actually pay is exported to Monk as a payable record, so finance's
// AR/AP sync sees it without anyone re-keying it.
//
// Monk doesn't publish a public write API we could verify (their MCP server is read-only), so:
//  - live: set MONK_EXPORT_URL (the full endpoint your Monk workspace gives you) + MONK_API_KEY.
//    We POST the record below as JSON with `Authorization: Bearer` and `Idempotency-Key`.
//  - mock (default, no keys): the exact same record is validated and stored in Mongo
//    collection `monk_exports`, so the dashboard can show what would have synced.
import { z } from "zod";
import { deps } from "@/lib/payout/deps";

export const MONK_SPONSOR = {
  name: "Monk",
  badge: "Powered by Monk",
  url: "https://monk.com",
  use: "Approved reimbursements sync to finance ops as payable records",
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

export const monkIsMocked = () => !process.env.MONK_EXPORT_URL || !process.env.MONK_API_KEY;

type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
/** tests: swap the HTTP client. pass null to restore. */
export function setMonkFetch(f: Fetch | null) {
  fetchImpl = f;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postLive(record: MonkRecord): Promise<string> {
  const f = fetchImpl ?? fetch;
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await f(process.env.MONK_EXPORT_URL!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.MONK_API_KEY}`,
          "idempotency-key": record.externalId,
        },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const body = MonkResponse.safeParse(await res.json().catch(() => ({})));
        return (body.success && (body.data.id ?? body.data.recordId)) || record.externalId;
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
    return { status: "exported", recordId: await postLive(record), at };
  } catch (e) {
    console.error("[monk] export failed", e);
    return { status: "failed", error: e instanceof Error ? e.message : String(e), at };
  }
}
