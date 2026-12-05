/**
 * Deterministic policy compiler for common phrasings. Used when Gemini is unavailable,
 * so editing the policy still changes the rules (and the backtest) with no API key.
 * Pure, fast (<1ms), no LLM.
 */
import { DEFAULT_RULES } from "./defaults";
import type { CategoryRule, ItemRule, LimitType, PolicyRules } from "./types";

type CatDef = { name: string; perDiem: CategoryRule["perDiem"]; trigger: RegExp; defaultUnit: LimitType };

const CATS: CatDef[] = [
  { name: "meals", perDiem: "meals", trigger: /\b(meals?|food|dinners?|lunch(es)?|breakfasts?|dining|restaurants?)\b/, defaultUnit: "per_transaction" },
  { name: "lodging", perDiem: "lodging", trigger: /\b(hotels?|lodging|accommodations?|airbnbs?|stays?)\b/, defaultUnit: "per_night" },
  { name: "transport", perDiem: null, trigger: /\b(rides?|rideshares?|ubers?|lyfts?|taxis?|cabs?|transport(ation)?|parking)\b/, defaultUnit: "per_transaction" },
  { name: "supplies", perDiem: null, trigger: /\b(office supplies|supplies)\b/, defaultUnit: "per_transaction" },
  { name: "airfare", perDiem: null, trigger: /\b(flights?|airfare|airlines?|plane tickets?)\b/, defaultUnit: "per_transaction" },
];
const MARKET: Record<string, CategoryRule["market"]> = { lodging: "hotel", airfare: "flight" };

const BANNED: { trigger: RegExp; label: string }[] = [
  { trigger: /\b(alcohol|booze|liquor|beer|wine|drinks)\b/, label: "alcohol" },
  { trigger: /\b(tobacco|cigarettes?|vap(e|ing)|nicotine)\b/, label: "tobacco" },
  { trigger: /\bgift ?cards?\b/, label: "gift cards" },
];

const NEGATION = /\b(no|never|not|don'?t|nor|excluded?|isn'?t|aren'?t|won'?t)\b/;

function unitOf(clause: string, fallback: LimitType): LimitType {
  if (/(\/|\ba |\bper |\beach )\s*(day)\b|\bdaily\b|\ba day\b/.test(clause)) return "per_day";
  if (/(\/|\ba |\bper |\beach )\s*night\b|\bnightly\b|\ba night\b/.test(clause)) return "per_night";
  if (/\b(each|per (purchase|ride|transaction|receipt|item|order)|a (ride|purchase))\b/.test(clause)) return "per_transaction";
  return fallback;
}

function dollars(clause: string): number | null {
  const m = clause.match(/\$\s?(\d+(?:\.\d+)?)(k)?/);
  return m ? parseFloat(m[1]) * (m[2] ? 1000 : 1) : null;
}

export type LocalCompile = { rules: PolicyRules; matched: number };

export function compileLocally(text: string): LocalCompile {
  const t = text.toLowerCase().replace(/(\d),(\d{3})/g, "$1$2");
  const clauses = t.split(/[.;\n,]|\band\b(?=\s+(?:no|never|max|receipts?|weekends?|hotels?|meals?|rides?))/).map((c) => c.trim()).filter(Boolean);
  let matched = 0;

  const categories = new Map<string, CategoryRule>();
  const exclusions: ItemRule[] = [];
  const rules: PolicyRules = {
    categories: [],
    exclusions: [],
    personalItems: [],
    dailyTotal: null,
    tripTotal: null,
    perDiem: false,
    weekend: "allow",
    weekendOkOnTrips: true,
    receiptRequiredOver: null,
    uncategorized: "reject",
    marketCheckPct: null,
  };

  for (const clause of clauses) {
    const amount = dollars(clause);

    // receipts over $X
    if (/\breceipts?\b/.test(clause)) {
      if (amount != null) {
        rules.receiptRequiredOver = amount;
        matched++;
      }
      continue;
    }

    // weekend rule
    if (/\bweekends?\b|\bsaturdays?\b|\bsundays?\b/.test(clause)) {
      rules.weekend = /\b(review|approv|flag|check|manager)/.test(clause) ? "flag" : NEGATION.test(clause) ? "reject" : "allow";
      rules.weekendOkOnTrips = /\b(unless|except)\b[^]*\b(trip|travel)/.test(clause) || !/\b(even|including)\b[^]*\b(trip|travel)/.test(clause);
      matched++;
      continue;
    }

    const mkt = clause.match(/\b(?:within|under|no more than)\s+(\d+)\s?%\s+(?:of|above|over)\s+(?:the\s+)?market/);
    if (mkt) {
      rules.marketCheckPct = parseFloat(mkt[1]);
      matched++;
    }

    if (/\bper diem\b|\bgsa\b/.test(clause)) {
      rules.perDiem = true;
      matched++;
    }

    // totals: "max $500 per day and $2000 per trip" (no spending category in the clause)
    const hasCategory = CATS.some((c) => c.trigger.test(clause));
    if (!hasCategory) {
      for (const m of clause.matchAll(/\$\s?(\d+(?:\.\d+)?)(k)?\s*(?:\/|per|a|each|for (?:a|the|each))\s*(day|trip)\b/g)) {
        const n = parseFloat(m[1]) * (m[2] ? 1000 : 1);
        if (m[3] === "trip") rules.tripTotal = n;
        else rules.dailyTotal = n;
        matched++;
      }
    }

    // banned items
    if (NEGATION.test(clause) || /\bbanned\b|\bprohibited\b/.test(clause)) {
      for (const b of BANNED) {
        if (b.trigger.test(clause) && !exclusions.some((x) => x.label === b.label)) {
          const base = DEFAULT_RULES.exclusions.find((x) => x.label === b.label);
          exclusions.push({ label: b.label, keywords: base?.keywords ?? [b.label] });
          matched++;
        }
      }
      if (/\bpersonal\b/.test(clause) && rules.personalItems.length === 0) {
        rules.personalItems = DEFAULT_RULES.personalItems;
        matched++;
      }
    }

    // category limits
    for (const c of CATS) {
      if (!c.trigger.test(clause)) continue;
      if (/\bper diem\b|\bgsa\b/.test(clause) && amount == null) continue; // "per diem replaces meal limits"
      const base = DEFAULT_RULES.categories.find((x) => x.name === c.name);
      const prev = categories.get(c.name);
      if (amount == null && prev) continue;
      categories.set(c.name, {
        name: c.name,
        keywords: base?.keywords ?? [c.name],
        limit: amount ?? prev?.limit ?? null,
        limitType: amount != null ? unitOf(clause, c.defaultUnit) : prev?.limitType ?? c.defaultUnit,
        perDiem: c.perDiem,
        market: MARKET[c.name] ?? null,
      });
      if (amount != null) matched++;
    }
  }

  // mentioned "personal" anywhere -> strip personal items
  if (rules.personalItems.length === 0 && /\bpersonal (items?|stuff|purchases?)\b/.test(t)) rules.personalItems = DEFAULT_RULES.personalItems;
  if (/\beverything else\b[^.]*\b(allowed|fine|covered)\b/.test(t) && !/\bnot covered\b/.test(t)) rules.uncategorized = "allow";
  if (/\b(anything|everything) else\b[^.]*\b(review|flag)/.test(t)) rules.uncategorized = "flag";

  rules.categories = CATS.map((c) => categories.get(c.name)).filter((c): c is CategoryRule => Boolean(c));
  rules.exclusions = exclusions;
  return { rules, matched };
}
