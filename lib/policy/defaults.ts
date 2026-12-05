import type { PolicyRules } from "./types";

export const DEFAULT_POLICY_TEXT = `Meals up to $75 a day, no alcohol.
Hotels under $250 a night. Rides under $60 each.
Office supplies under $100 per purchase.
Flights and hotels must be within 25% of the market price.
When traveling, GSA per diem for the city replaces the meal and hotel limits.
Never reimburse tobacco or gift cards. Personal items like shampoo or snacks aren't covered.
Max $500 per day and $2,000 per trip.
Weekend spending needs review unless you're on a trip.
Receipts required over $75.`;

/** Hardcoded fallback used when Gemini is down, unset, or returns junk. Matches DEFAULT_POLICY_TEXT. */
export const DEFAULT_RULES: PolicyRules = {
  categories: [
    {
      name: "meals",
      keywords: [
        "restaurant", "coffee", "cafe", "dinner", "lunch", "breakfast", "grill", "bistro", "diner",
        "steakhouse", "pizza", "sushi", "taco", "burger", "kitchen", "starbucks", "chipotle", "sweetgreen",
        "convenience", "deli", "bakery",
      ],
      limit: 75,
      limitType: "per_day",
      perDiem: "meals",
      market: null,
    },
    {
      name: "lodging",
      keywords: ["hotel", "inn", "marriott", "hilton", "hyatt", "airbnb", "motel", "lodging", "resort", "suites"],
      limit: 250,
      limitType: "per_night",
      perDiem: "lodging",
      market: "hotel",
    },
    {
      name: "transport",
      keywords: ["rideshare", "uber", "lyft", "taxi", "cab", "parking", "transit", "train", "amtrak"],
      limit: 60,
      limitType: "per_transaction",
      perDiem: null,
      market: null,
    },
    {
      name: "supplies",
      keywords: ["office supplies", "paperline", "corner pharmacy", "staples", "office depot", "walgreens", "pharmacy", "duane reade", "supplies"],
      limit: 100,
      limitType: "per_transaction",
      perDiem: null,
      market: null,
    },
    {
      name: "airfare",
      keywords: ["airline", "airlines", "airfare", "flight", "delta", "united airlines", "american airlines", "jetblue", "southwest", "alaska airlines", "spirit airlines"],
      limit: null,
      limitType: "per_transaction",
      perDiem: null,
      market: "flight",
    },
  ],
  exclusions: [
    {
      label: "alcohol",
      keywords: [
        "beer", "wine", "vodka", "whiskey", "whisky", "tequila", "rum", "gin", "cocktail", "margarita",
        "ipa", "lager", "stout", "pilsner", "pale ale", "champagne", "prosecco", "sake", "mimosa", "sangria",
        "hard seltzer", "liquor", "bourbon", "scotch", "martini", "mojito", "spritz", "negroni", "old fashioned",
      ],
    },
    {
      label: "tobacco",
      keywords: ["tobacco", "cigarette", "cigar", "marlboro", "camel", "newport", "vape", "juul", "nicotine", "zyn", "e-cig"],
    },
    {
      label: "gift cards",
      keywords: ["gift card", "giftcard", "prepaid card", "visa gift", "amex gift", "amazon gift", "itunes card", "google play card"],
    },
  ],
  personalItems: [
    {
      label: "personal care",
      keywords: [
        "shampoo", "conditioner", "body wash", "deodorant", "toothpaste", "toothbrush", "floss", "mouthwash",
        "razor", "shaving", "makeup", "mascara", "lipstick", "lotion", "moisturizer", "perfume", "cologne",
        "nail polish", "hair dye", "tampons", "condoms", "sunscreen",
      ],
    },
    {
      label: "health",
      keywords: ["vitamin", "vitamins", "prescription", "rx", "allergy", "ibuprofen", "advil", "tylenol", "cold medicine", "melatonin", "supplement"],
    },
    {
      label: "snacks",
      keywords: ["candy", "chocolate", "chips", "gum", "snack", "soda", "energy drink", "ice cream", "cookies"],
    },
    {
      label: "household",
      keywords: ["greeting card", "magazine", "pet food", "cat food", "dog food", "toy", "baby"],
    },
  ],
  dailyTotal: 500,
  tripTotal: 2000,
  perDiem: true,
  weekend: "flag",
  weekendOkOnTrips: true,
  receiptRequiredOver: 75,
  uncategorized: "reject",
  marketCheckPct: 25,
};
