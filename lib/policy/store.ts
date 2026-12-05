import { getDb } from "@/lib/db";
import { DEFAULT_POLICY_TEXT, DEFAULT_RULES } from "./defaults";
import { PolicyRules } from "./types";

/**
 * Where the active policy lives. Uses Mongo (collection "policy", doc _id "active", same db as lib/db)
 * when MONGODB_URI is set, otherwise an in-memory copy. Reads never throw: worst case
 * you get the defaults.
 */

export type StoredPolicy = {
  text: string;
  rules: PolicyRules;
  source: "gemini" | "fallback" | "default";
  updatedAt: string;
};

const DEFAULT: StoredPolicy = {
  text: DEFAULT_POLICY_TEXT,
  rules: DEFAULT_RULES,
  source: "default",
  updatedAt: new Date(0).toISOString(),
};

type G = { __policyMem?: StoredPolicy };
const g = globalThis as unknown as G;

async function collection() {
  if (!process.env.MONGODB_URI) return null;
  return (await getDb()).collection<StoredPolicy & { _id: string }>("policy");
}

export async function getActivePolicy(): Promise<StoredPolicy> {
  try {
    const col = await collection();
    if (col) {
      const doc = await col.findOne({ _id: "active" });
      if (doc) {
        const rules = PolicyRules.safeParse(doc.rules);
        if (rules.success) return { text: doc.text, rules: rules.data, source: doc.source, updatedAt: doc.updatedAt };
      }
      return g.__policyMem ?? DEFAULT;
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
    const col = await collection();
    if (col) await col.replaceOne({ _id: "active" }, doc, { upsert: true });
  } catch (e) {
    console.error("[policy] mongo write failed, kept in memory only", e);
  }
  return doc;
}
