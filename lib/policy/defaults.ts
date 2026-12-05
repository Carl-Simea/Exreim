import type { PolicyRules } from "./types";

export const DEFAULT_POLICY_TEXT =
  "Meals $75/day, no alcohol, hotels under $250 a night, supplies under $100.";

/** Hardcoded fallback used when Gemini is down, unset, or returns junk. */
export const DEFAULT_RULES: PolicyRules = {
  categories: [
    {
      name: "meals",
      keywords: [
        "restaurant", "dinner", "lunch", "breakfast", "cafe", "coffee", "grill",
        "bar", "pizza", "taco", "burger", "sushi", "kitchen", "bistro", "diner",
        "starbucks", "chipotle", "food", "meal",
      ],
      limit: 75,
      limitType: "per_day",
    },
    {
      name: "lodging",
      keywords: ["hotel", "inn", "marriott", "hilton", "hyatt", "airbnb", "motel", "lodging", "resort"],
      limit: 250,
      limitType: "per_night",
    },
    {
      name: "supplies",
      keywords: ["cvs", "walgreens", "staples", "office", "pharmacy", "target", "supplies", "depot", "store"],
      limit: 100,
      limitType: "per_transaction",
    },
  ],
  exclusions: [
    {
      label: "alcohol",
      keywords: [
        "beer", "wine", "vodka", "whiskey", "whisky", "tequila", "rum", "gin",
        "cocktail", "margarita", "ipa", "lager", "stout", "pilsner", "pale ale",
        "champagne", "prosecco", "sake", "mimosa", "sangria", "hard seltzer", "liquor",
        "bourbon", "scotch", "martini", "mojito", "spritz",
      ],
    },
  ],
};
