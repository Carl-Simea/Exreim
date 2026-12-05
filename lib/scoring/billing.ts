// Hand-off to agent C (Monk rebills). Their contract, from lib/payout/billable.ts:
//   decisions.billable = { clientId, clientName, projectId?, projectName?, confidence, evidence, source: "cognee" }
// and nothing under 0.6 confidence is ever invoiced. Suggestions (autoBill=false) map to null, so a guess can't bill a client.
import { z } from "zod";
import { cogneeConfigured, cogneeSyncGraph } from "../sponsors/cognee";
import { getDb } from "../sponsors/mongodb";
import type { BillableTag } from "./clients";

export const RebillTag = z.object({
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  source: z.literal("cognee"),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
});
export type RebillTag = z.infer<typeof RebillTag>;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function toRebillTag(b: BillableTag | undefined | null): RebillTag | null {
  if (!b || !b.autoBill) return null;
  return RebillTag.parse({
    clientId: `client_${slug(b.client)}`,
    clientName: b.client,
    projectId: `project_${slug(b.project)}`,
    projectName: b.project,
    source: "cognee",
    confidence: b.confidence,
    evidence: b.via === "trip" ? `trip for "${b.evidence}"` : `during "${b.evidence}"`,
  });
}

/**
 * Stores the tag on the decision and the transaction (agent C reads decisions.billable, then transactions.billable)
 * and adds the fact to Cognee's graph.
 * Safe to call for every decision: no-op for null tags, never throws.
 */
export async function writeBillableTag(
  transactionId: string,
  b: BillableTag | undefined | null,
  ctx: { employeeName?: string; merchant?: string; amount?: number } = {}
): Promise<RebillTag | null> {
  const tag = toRebillTag(b);
  if (!tag) return null;
  try {
    const db = await getDb();
    // agent C reads decisions.billable, then transactions.billable; write both so order of inserts doesn't matter
    await Promise.all([
      db?.collection("decisions").updateOne({ transactionId }, { $set: { billable: tag } }),
      db?.collection("transactions").updateOne({ id: transactionId }, { $set: { billable: tag } }),
    ]);
  } catch (err) {
    console.warn("[scoring] could not store billable tag:", (err as Error).message);
  }
  if (cogneeConfigured()) {
    const who = ctx.employeeName ?? "An employee";
    const money = ctx.amount != null ? `$${ctx.amount.toFixed(2)} ` : "";
    void cogneeSyncGraph([`${who} spent ${money}at ${ctx.merchant ?? "a merchant"} for ${tag.projectName} (client ${tag.clientName}).`]);
  }
  return tag;
}
