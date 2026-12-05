/** The four demo stores, each a checkout at /checkout/<slug>. Client-safe. */
import type { ScenarioKey } from "./scenarios";
import { DINNER } from "./scenarios";

export type StoreItem = { id: string; name: string; detail: string; price: number; quantity: number; emoji: string; tint: string };

export type Store = {
  slug: "corner-pharmacy" | "paperline" | "bayside-grill" | "night-owl";
  scenario: ScenarioKey;
  name: string;
  /** shown under the logo */
  tagline: string;
  merchant: string;
  category: string;
  /** brand color (header, buttons) */
  color: string;
  /** darker shade for pressed states */
  dark: string;
  emoji: string;
  /** "pickup" line on the cart */
  fulfillment: string;
  items: StoreItem[];
  taxRate: number;
  /** fixed tip in dollars (restaurant/bar tabs) */
  tip: number;
  /** what happens, for the hub and the regression */
  expect: "unsure" | "work" | "partial" | "blocked";
  /** short line under the QR on the big screen */
  hint: string;
};

const round = (n: number) => Math.round(n * 100) / 100;

export const STORES: Store[] = [
  {
    slug: "corner-pharmacy",
    scenario: "office",
    name: "Corner Pharmacy",
    tagline: "health · home · office",
    merchant: "Corner Pharmacy",
    category: "pharmacy",
    color: "#0f766e",
    dark: "#115e59",
    emoji: "🧻",
    fulfillment: "Ready in 1 hour · Store pickup",
    items: [
      { id: "tp", name: "Ultra Soft Toilet Paper", detail: "12 Mega Rolls", price: 14.2, quantity: 1, emoji: "🧻", tint: "bg-sky-50" },
      { id: "soap", name: "Foaming Hand Soap", detail: "2 pack · 7.5 fl oz", price: 6.49, quantity: 1, emoji: "🧼", tint: "bg-emerald-50" },
      { id: "paper", name: "Copy Paper, 8.5 x 11", detail: "500 sheets", price: 10.99, quantity: 1, emoji: "📄", tint: "bg-amber-50" },
    ],
    taxRate: 0.0625,
    tip: 0,
    expect: "unsure",
    hint: "Mixed cart → asks you Y/N",
  },
  {
    slug: "paperline",
    scenario: "supplies",
    name: "Paperline Office Supply",
    tagline: "everything for the desk",
    merchant: "Paperline Office Supply",
    category: "office supplies",
    color: "#1d4ed8",
    dark: "#1e40af",
    emoji: "🖨️",
    fulfillment: "Ready in 30 min · Store pickup",
    items: [
      { id: "ink", name: "Black Ink Cartridge, XL", detail: "Printer ink · ~600 pages", price: 34.99, quantity: 1, emoji: "🖨️", tint: "bg-indigo-50" },
      { id: "nb", name: "Spiral Notebooks", detail: "5 pack · college ruled", price: 12.49, quantity: 1, emoji: "📓", tint: "bg-sky-50" },
    ],
    taxRate: 0.08875,
    tip: 0,
    expect: "work",
    hint: "Clearly work → auto-approved",
  },
  {
    slug: "bayside-grill",
    scenario: "dinner",
    name: "Bayside Grill",
    tagline: "seafood & steaks on the water",
    merchant: DINNER.merchant,
    category: DINNER.category,
    color: "#b45309",
    dark: "#92400e",
    emoji: "🍽️",
    fulfillment: "Table 12 · 2 guests · Dinner w/ Northwind CFO",
    items: [
      { id: "salmon", name: "Grilled Salmon", detail: "lemon butter, greens", price: 26, quantity: 1, emoji: "🐟", tint: "bg-orange-50" },
      { id: "ribeye", name: "Ribeye Steak", detail: "12 oz, fries", price: 32, quantity: 1, emoji: "🥩", tint: "bg-rose-50" },
      { id: "beer", name: "Draft IPA beer", detail: "2 × $9.00", price: 18, quantity: 2, emoji: "🍺", tint: "bg-amber-50" },
    ],
    taxRate: 0.0888,
    tip: 6.17,
    expect: "partial",
    hint: "Client dinner → beers cut",
  },
  {
    slug: "night-owl",
    scenario: "bar",
    name: "Night Owl Bar",
    tagline: "cocktails · late",
    merchant: "Night Owl Bar",
    // card networks code it as food & drink; what gets it blocked is what was ordered (alcohol)
    category: "restaurant",
    color: "#6d28d9",
    dark: "#5b21b6",
    emoji: "🍸",
    fulfillment: "Bar tab · Seat 4",
    items: [
      { id: "of", name: "Old Fashioned cocktail", detail: "2 × $16.00", price: 32, quantity: 2, emoji: "🥃", tint: "bg-amber-50" },
      { id: "em", name: "Espresso Martini cocktail", detail: "house special", price: 16, quantity: 1, emoji: "🍸", tint: "bg-violet-50" },
    ],
    taxRate: 0.08875,
    tip: 8,
    expect: "blocked",
    hint: "Cocktails → blocked by policy",
  },
];

export const storeBySlug = (slug: string) => STORES.find((s) => s.slug === slug) ?? null;
export const storeByScenario = (k: ScenarioKey) => STORES.find((s) => s.scenario === k) ?? null;

export function totals(s: Store) {
  const subtotal = round(s.items.reduce((t, i) => t + i.price, 0));
  // the dinner total is what's printed on the receipt image
  const tax = s.scenario === "dinner" ? 6.75 : round(subtotal * s.taxRate);
  const tip = s.tip;
  return { subtotal, tax, tip, total: round(subtotal + tax + tip) };
}
