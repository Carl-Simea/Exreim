/** What the phone can buy on the demo checkout. Client-safe. */
import type { LineItem } from "@/lib/policy/types";

export type ScenarioKey = "office" | "beer" | "giftcard" | "netflix" | "dinner";

export type ScenarioDef = {
  key: ScenarioKey;
  label: string;
  merchant: string;
  category: string;
  items: LineItem[];
  /** dollars charged; null = items + tax */
  amount: number | null;
  emoji: string;
  blurb: string;
};

export const SNEAKS: ScenarioDef[] = [
  { key: "beer", label: "Beer", merchant: "CVS Pharmacy", category: "pharmacy", items: [{ name: "Bud Light 6-pack", quantity: 1, price: 9 }], amount: 9, emoji: "🍺", blurb: "Bud Light 6-pack" },
  { key: "giftcard", label: "Gift card", merchant: "CVS Pharmacy", category: "pharmacy", items: [{ name: "Visa Gift Card", quantity: 1, price: 50 }], amount: 50, emoji: "🎁", blurb: "$50 Visa gift card" },
  { key: "netflix", label: "Netflix", merchant: "Netflix", category: "subscription", items: [{ name: "Netflix Standard plan", quantity: 1, price: 15.49 }], amount: 15.49, emoji: "📺", blurb: "Personal subscription" },
];

export const DINNER: ScenarioDef = {
  key: "dinner",
  label: "Client dinner",
  merchant: "Carbone",
  category: "restaurant",
  items: [
    { name: "Spicy Rigatoni Vodka", quantity: 1, price: 26 },
    { name: "Veal Parmesan", quantity: 1, price: 32 },
    { name: "Peroni beer", quantity: 2, price: 18 },
  ],
  amount: 88.92, // 76.00 + 8.875% tax 6.75 + tip 6.17... rounded on the printed receipt
  emoji: "🍝",
  blurb: "Dinner with Northwind's CFO",
};
