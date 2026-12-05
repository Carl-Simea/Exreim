/**
 * Active policy storage. Lives in agent A's `policy` collection as one doc, `_id: "active"`;
 * this module owns the doc's shape:
 *   { _id: "active", companyId, text, rules, source, warnings, updatedAt }
 * Falls back to an in-memory copy when MONGODB_URI isn't set or Mongo errors.
 * Reads never throw: worst case you get the defaults.
 */
import { DEFAULT_POLICY_TEXT, DEFAULT_RULES } from "./defaults";
import { lintPolicy, type PolicyWarning } from "./lint";
import { z } from "zod";
import { PolicyRules } from "./types";

const StoredDoc = z.object({
  text: z.string(),
  rules: PolicyRules,
  source: z.enum(["gemini", "local", "fallback", "default"]).catch("gemini"),
  warnings: z.array(z.object({ rule: z.string().nullable(), message: z.string() })).optional(),
  updatedAt: z.string().optional(),
});

export type StoredPolicy = {
  text: string;
  rules: PolicyRules;
  source: "gemini" | "local" | "fallback" | "default";
  warnings: PolicyWarning[];
  updatedAt: string;
};

export const COMPANY_ID = process.env.COMPANY_ID || "co_acme";
const ACTIVE_ID = "active";

const DEFAULT: StoredPolicy = {
  text: DEFAULT_POLICY_TEXT,
  rules: DEFAULT_RULES,
  source: "default",
  warnings: lintPolicy(DEFAULT_POLICY_TEXT, DEFAULT_RULES),
  updatedAt: new Date(0).toISOString(),
};

const g = globalThis as unknown as { __policyMem?: StoredPolicy };

async function policyCollection() {
  if (!process.env.MONGODB_URI) return null;
  const { getDb } = await import("@/lib/db");
  return (await getDb()).collection<{ _id: string } & Record<string, unknown>>("policy");
}

export async function getActivePolicy(): Promise<StoredPolicy> {
  try {
    const col = await policyCollection();
    if (col) {
      const doc = StoredDoc.safeParse(await col.findOne({ _id: ACTIVE_ID }));
      // the seed may write a placeholder doc without `rules`: treat it as "no policy yet"
      if (doc.success) {
        const d = doc.data;
        return { text: d.text, rules: d.rules, source: d.source, warnings: d.warnings ?? lintPolicy(d.text, d.rules), updatedAt: d.updatedAt ?? new Date().toISOString() };
      }
    }
  } catch (e) {
    console.error("[policy] mongo read failed, using memory/default", e);
  }
  return g.__policyMem ?? DEFAULT;
}

/** Convenience for the charge flow: just the rules. */
export async function getActiveRules(): Promise<PolicyRules> {
  return (await getActivePolicy()).rules;
}

export async function saveActivePolicy(p: Omit<StoredPolicy, "updatedAt">): Promise<StoredPolicy> {
  const doc: StoredPolicy = { ...p, updatedAt: new Date().toISOString() };
  g.__policyMem = doc;
  try {
    const col = await policyCollection();
    if (col) await col.updateOne({ _id: ACTIVE_ID }, { $set: { companyId: COMPANY_ID, ...doc } }, { upsert: true });
  } catch (e) {
    console.error("[policy] mongo write failed, kept in memory only", e);
  }
  return doc;
}
