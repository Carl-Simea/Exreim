import { DEFAULT_RULES } from "./defaults";
import { geminiJson } from "./gemini";
import { lintPolicy, type PolicyWarning } from "./lint";
import { compileLocally } from "./local-compile";
import { PolicyRules } from "./types";

export type CompileResult = {
  rules: PolicyRules;
  /** "gemini": model; "local": deterministic parser (no key / model failed); "fallback": hardcoded defaults */
  source: "gemini" | "local" | "fallback";
  /** ambiguity warnings: model assumptions + deterministic lint */
  warnings: PolicyWarning[];
  error?: string;
};

const PROMPT = `You convert a company's plain-English expense policy into JSON rules for an automatic reimbursement engine.

Return ONLY JSON with exactly this shape:
{
  "rules": {
    "categories": [
      {
        "name": string,               // short lowercase: "meals", "lodging", "transport", "supplies", ...
        "keywords": string[],         // 10-25 lowercase words that appear in MERCHANT NAMES or CARD CATEGORIES for this spend.
                                      // Card categories look like: restaurant, coffee, hotel, rideshare, office_supplies, pharmacy, convenience.
        "limit": number | null,       // dollar cap, null if none given
        "limitType": "per_day" | "per_transaction" | "per_night",
        "perDiem": "meals" | "lodging" | null,  // "meals" for the food category, "lodging" for hotels, else null
        "market": "hotel" | "flight" | null     // "hotel" for hotels, "flight" for airfare, else null
      }
    ],
    "exclusions": [ { "label": string, "keywords": string[] } ],     // NEVER reimbursed, e.g. alcohol, tobacco, gift cards. 10-30 lowercase words seen on RECEIPT LINES.
    "personalItems": [ { "label": string, "keywords": string[] } ],  // personal stuff stripped from mixed receipts (shampoo, snacks...). [] if the policy says nothing.
    "dailyTotal": number | null,          // max per employee per day across everything
    "tripTotal": number | null,           // max per trip
    "perDiem": boolean,                   // true if the policy says to use GSA / city per diem when traveling
    "weekend": "allow" | "flag" | "reject",
    "weekendOkOnTrips": boolean,
    "receiptRequiredOver": number | null,
    "uncategorized": "reject" | "flag" | "allow",  // charges matching no category. Default "reject".
    "marketCheckPct": number | null       // "within 25% of market price" -> 25. null if the policy doesn't compare to market prices
  },
  "warnings": [ { "rule": string | null, "message": string } ]
}

Rules:
- "$75/day" => per_day. "hotels under $250" => lodging per_night. "supplies under $100" => per_transaction.
- "no X" / "never X" => an exclusion.
- "needs review/approval" => "flag". "not reimbursed/not allowed" => "reject".
- Use ONLY what the policy says. Don't invent limits; use null / "allow" / false when unstated.
- "warnings": one short plain sentence per thing that was ambiguous and the assumption you made
  (e.g. "Hotel limit doesn't say per night or per stay; assumed per night."). [] if nothing was ambiguous.

Policy:
"""
{{POLICY}}
"""`;

/**
 * Plain-English policy -> validated PolicyRules.
 * Gemini first; if the key is missing or the output fails validation, the deterministic
 * local parser; if that finds nothing, the hardcoded defaults. Never throws.
 */
export async function compilePolicy(policyText: string): Promise<CompileResult> {
  const text = policyText.trim();
  const fallback = (error: string): CompileResult => {
    const local = compileLocally(text);
    if (local.matched > 0 && local.rules.categories.length > 0) {
      return { rules: local.rules, source: "local", warnings: lintPolicy(text, local.rules), error };
    }
    return { rules: DEFAULT_RULES, source: "fallback", warnings: lintPolicy(text, DEFAULT_RULES), error };
  };
  if (!text) return fallback("empty policy");

  try {
    const raw = (await geminiJson(PROMPT.replace("{{POLICY}}", text.slice(0, 4000)))) as Record<string, unknown> | null;
    // accept { rules, warnings } or bare rules
    const rulesRaw = raw && typeof raw === "object" && "rules" in raw ? raw.rules : raw;
    const parsed = PolicyRules.safeParse(rulesRaw);
    if (!parsed.success) return fallback(`invalid rules: ${parsed.error.message}`);
    const rules = normalize(parsed.data);
    if (rules.categories.length === 0 && rules.exclusions.length === 0) return fallback("model returned no rules");

    const modelWarnings = Array.isArray(raw?.warnings)
      ? (raw.warnings as unknown[])
          .map((w) =>
            typeof w === "string"
              ? { rule: null, message: w }
              : w && typeof w === "object" && typeof (w as PolicyWarning).message === "string"
                ? { rule: (w as PolicyWarning).rule ?? null, message: (w as PolicyWarning).message }
                : null,
          )
          .filter((w): w is PolicyWarning => w !== null)
      : [];
    return { rules, source: "gemini", warnings: mergeWarnings(modelWarnings, lintPolicy(text, rules)) };
  } catch (e) {
    return fallback(e instanceof Error ? e.message : String(e));
  }
}

function mergeWarnings(a: PolicyWarning[], b: PolicyWarning[]): PolicyWarning[] {
  const seen = new Set<string>();
  return [...a, ...b].filter((w) => {
    const k = w.message.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function normalize(rules: PolicyRules): PolicyRules {
  const clean = (ks: string[]) => [...new Set(ks.map((k) => k.toLowerCase().trim()).filter(Boolean))];
  return {
    ...rules,
    categories: rules.categories.map((c) => ({ ...c, name: c.name.toLowerCase().trim(), keywords: clean(c.keywords) })),
    exclusions: rules.exclusions.map((x) => ({ ...x, label: x.label.toLowerCase().trim(), keywords: clean(x.keywords) })),
    personalItems: rules.personalItems.map((x) => ({ ...x, label: x.label.toLowerCase().trim(), keywords: clean(x.keywords) })),
  };
}
