/**
 * Deterministic ambiguity checks on (policy text, compiled rules). Runs on top of
 * whatever warnings Gemini returns, so the page always shows something honest even
 * when the model is down. Pure.
 */
import type { PolicyRules } from "./types";

export type PolicyWarning = {
  /** rule the warning is about: a category name, "exclusions", "weekend"... or null for the whole text */
  rule: string | null;
  message: string;
};

const VAGUE = ["reasonable", "appropriate", "excessive", "case by case", "case-by-case", "discretion", "usually", "generally", "sometimes", "modest", "within reason"];

export function lintPolicy(text: string, rules: PolicyRules): PolicyWarning[] {
  const t = text.toLowerCase();
  const out: PolicyWarning[] = [];
  const has = (re: RegExp) => re.test(t);

  for (const word of VAGUE) {
    if (t.includes(word)) out.push({ rule: null, message: `"${word}" can't be checked automatically, so it's ignored. Give a dollar amount instead.` });
  }

  // dollar amounts that didn't land anywhere in the rules
  const ruleNumbers = new Set<number>(
    [
      ...rules.categories.map((c) => c.limit),
      rules.dailyTotal,
      rules.tripTotal,
      rules.receiptRequiredOver,
    ].filter((n): n is number => n != null),
  );
  for (const m of t.matchAll(/\$\s?([\d,]+(?:\.\d+)?)(k?)/g)) {
    const n = parseFloat(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
    if (!ruleNumbers.has(n)) out.push({ rule: null, message: `$${n.toLocaleString()} in the policy didn't turn into a rule. Check the wording.` });
  }

  for (const c of rules.categories) {
    if (c.limit == null && !(rules.perDiem && c.perDiem) && !(c.market && rules.marketCheckPct != null)) {
      out.push({ rule: c.name, message: `No limit for ${c.name}, so any amount gets approved.` });
    }
    if (c.keywords.length < 3) {
      out.push({ rule: c.name, message: `${c.name} only matches ${c.keywords.length} merchant word(s), so real charges may not match it.` });
    }
  }

  const lodging = rules.categories.find((c) => c.perDiem === "lodging" || /hotel|lodging/.test(c.name));
  if (lodging && lodging.limitType !== "per_night" && has(/hotel|lodging/) && !has(/per night|a night|\/night|nightly|per stay/)) {
    out.push({ rule: lodging.name, message: `"Hotels under $${lodging.limit}" doesn't say per night or per stay. Assumed ${lodging.limitType.replace("_", " ")}.` });
  } else if (lodging && lodging.limitType === "per_night" && has(/hotel|lodging/) && !has(/per night|a night|\/night|nightly|per stay/)) {
    out.push({ rule: lodging.name, message: `Hotel limit doesn't say per night or per stay. Assumed per night.` });
  }

  const meals = rules.categories.find((c) => c.perDiem === "meals" || /meal|food/.test(c.name));
  if (meals && meals.limit != null && has(/meal/) && !has(/a day|per day|\/day|daily|per meal|each/)) {
    out.push({ rule: meals.name, message: `Meal limit doesn't say per meal or per day. Assumed ${meals.limitType.replace("_", " ")}.` });
  }

  if (has(/trip/) && rules.tripTotal == null) out.push({ rule: "tripTotal", message: "The policy mentions trips but no trip total was found." });
  if (has(/weekend|saturday|sunday/) && rules.weekend === "allow") out.push({ rule: "weekend", message: "The policy mentions weekends but no weekend rule was set." });
  if (has(/receipt/) && rules.receiptRequiredOver == null) out.push({ rule: "receipt", message: "The policy mentions receipts but no dollar threshold, so receipts aren't required." });
  if (has(/per diem|gsa/) && !rules.perDiem) out.push({ rule: "perDiem", message: "The policy mentions per diem but it wasn't turned on." });
  if (rules.perDiem && !has(/per diem|gsa/)) out.push({ rule: "perDiem", message: "Per diem is on but the policy text never mentions it." });

  for (const x of rules.exclusions) {
    if (x.keywords.length < 3) out.push({ rule: "exclusions", message: `"No ${x.label}" only matches ${x.keywords.length} word(s) on receipts, so it'll miss most items.` });
  }

  if (rules.categories.length === 0) out.push({ rule: null, message: "No spending categories found, so every charge will be treated as uncategorized." });

  // dedupe
  const seen = new Set<string>();
  return out.filter((w) => (seen.has(w.message) ? false : (seen.add(w.message), true)));
}
