import { DEFAULT_RULES } from "./defaults";
import { geminiJson } from "./gemini";
import { PolicyRules } from "./types";

export type CompileResult = {
  rules: PolicyRules;
  /** "gemini" if the model produced valid rules, "fallback" if we used the defaults */
  source: "gemini" | "fallback";
  error?: string;
};

const PROMPT = `You convert a company's plain-English expense policy into JSON rules.

Return ONLY JSON with exactly this shape:
{
  "categories": [
    {
      "name": string,            // short lowercase: "meals", "lodging", "supplies", "travel", ...
      "keywords": string[],      // 10-25 lowercase words that would appear in a MERCHANT NAME or category for this kind of spend (e.g. meals: "restaurant","grill","cafe","starbucks")
      "limit": number | null,    // dollar cap, null if the policy gives none
      "limitType": "per_day" | "per_transaction" | "per_night"
    }
  ],
  "exclusions": [
    {
      "label": string,           // short lowercase reason, e.g. "alcohol", "tobacco"
      "keywords": string[]       // 10-30 lowercase words that would appear in a RECEIPT LINE ITEM for this (alcohol: "beer","wine","ipa","margarita",...)
    }
  ]
}

Rules:
- "$75/day" => per_day. "hotels under $250" => lodging, per_night. "supplies under $100" => per_transaction.
- "no X" => an exclusion.
- Use only what the policy says; do not invent limits.

Policy:
"""
{{POLICY}}
"""`;

/**
 * Plain-English policy -> validated PolicyRules via Gemini.
 * Never throws: on any failure it returns the hardcoded defaults with source "fallback".
 */
export async function compilePolicy(policyText: string): Promise<CompileResult> {
  const text = policyText.trim();
  if (!text) return { rules: DEFAULT_RULES, source: "fallback", error: "empty policy" };

  try {
    const raw = await geminiJson(PROMPT.replace("{{POLICY}}", text.slice(0, 4000)));
    const parsed = PolicyRules.safeParse(raw);
    if (!parsed.success) {
      return { rules: DEFAULT_RULES, source: "fallback", error: `invalid rules: ${parsed.error.message}` };
    }
    if (parsed.data.categories.length === 0 && parsed.data.exclusions.length === 0) {
      return { rules: DEFAULT_RULES, source: "fallback", error: "model returned no rules" };
    }
    return { rules: normalize(parsed.data), source: "gemini" };
  } catch (e) {
    return { rules: DEFAULT_RULES, source: "fallback", error: e instanceof Error ? e.message : String(e) };
  }
}

function normalize(rules: PolicyRules): PolicyRules {
  const clean = (ks: string[]) => [...new Set(ks.map((k) => k.toLowerCase().trim()).filter(Boolean))];
  return {
    categories: rules.categories.map((c) => ({ ...c, name: c.name.toLowerCase().trim(), keywords: clean(c.keywords) })),
    exclusions: rules.exclusions.map((x) => ({ ...x, label: x.label.toLowerCase().trim(), keywords: clean(x.keywords) })),
  };
}
