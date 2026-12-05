/**
 * Active policy storage. Lives in agent A's `policy` collection, one doc per company
 * (COMPANY_ID, default "co_acme"); this module owns the doc's shape:
 *   { companyId, text, rules, source, warnings, updatedAt }
 * Falls back to an in-memory copy when MONGODB_URI isn't set or Mongo errors.
 * Reads never throw: worst case you get the defaults.
 */
import { DEFAULT_POLICY_TEXT, DEFAULT_RULES } from "./defaults";
import { lintPolicy, type PolicyWarning } from "./lint";
import { PolicyRules } from "./types";

export type StoredPolicy = {
  text: string;
  rules: PolicyRules;
  source: "gemini" | "fallback" | "default";
  warnings: PolicyWarning[];
  updatedAt: string;
};

export const COMPANY_ID = process.env.COMPANY_ID || "co_acme";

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
  const { collections } = await import("@/lib/db");
  return (await collections()).policy;
}

export async function getActivePolicy(): Promise<StoredPolicy> {
  try {
    const col = await policyCollection();
    if (col) {
      const doc = await col.findOne({ companyId: COMPANY_ID });
      const rules = doc ? PolicyRules.safeParse(doc.rules) : null;
      // the seed writes a placeholder doc without `rules`: treat it as "no policy yet"
      if (doc && rules?.success && typeof doc.text === "string") {
        return {
          text: doc.text,
          rules: rules.data,
          source: doc.source ?? "gemini",
          warnings: Array.isArray(doc.warnings) ? doc.warnings : lintPolicy(doc.text, rules.data),
          updatedAt: doc.updatedAt ?? new Date().toISOString(),
        };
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
    if (col) await col.updateOne({ companyId: COMPANY_ID }, { $set: { companyId: COMPANY_ID, ...doc } }, { upsert: true });
  } catch (e) {
    console.error("[policy] mongo write failed, kept in memory only", e);
  }
  return doc;
}
