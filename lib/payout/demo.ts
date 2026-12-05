// DEMO_MODE=true: every external call agent C makes (Twilio, Stripe, Coinbase CDP, Monk, and the
// Gemini explainer on the charge path) returns an instant, realistic mock. Bad venue wifi can't
// stall or break the live demo. Mongo is still real: the ledger, history and timings are all
// genuine, only the outbound network hops are skipped.
//
// Texts still land in the `messages` collection, so the dashboard's phone view shows them.

// On Vercel the deploy is the live demo, so DEMO_MODE defaults to on there (set DEMO_MODE=false to go real).
// Locally and in tests it stays off unless set.
export const isDemo = () => /^(1|true|yes|on)$/i.test(process.env.DEMO_MODE ?? (process.env.VERCEL ? "true" : ""));

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const HEX = "0123456789abcdef";
const rand = (alphabet: string, n: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => alphabet[b % alphabet.length]).join("");

/** ids shaped like the real thing, so screenshots and the ledger look right */
export const demoIds = {
  twilioSid: () => `SM${rand(HEX, 32)}`,
  stripePaymentIntent: () => `pi_3${rand(ALNUM, 23)}`,
  baseTxHash: () => `0x${rand(HEX, 64)}`,
};

// ---------- receipt photo ----------

type DemoReceipt = {
  merchant: string;
  total: number;
  subtotal: number;
  tax: number;
  tip: null;
  items: { name: string; quantity: number; price: number; purpose: "work" | "personal" | "unclear" }[];
};

const LINES: Record<string, [name: string, share: number][]> = {
  restaurant: [["Entrees (2)", 0.62], ["Shared appetizers", 0.24], ["Sparkling water", 0.14]],
  meals: [["Entrees (2)", 0.62], ["Shared appetizers", 0.24], ["Sparkling water", 0.14]],
  coffee: [["Latte", 0.55], ["Breakfast sandwich", 0.45]],
  office_supplies: [["Printer paper (5 reams)", 0.6], ["Toner cartridge", 0.4]],
  hotel: [["Room, 1 night", 0.86], ["Occupancy tax", 0.14]],
};

/**
 * In demo mode the MMS photo is neither downloaded nor sent to vision: this stands in for the
 * parsed receipt, itemized to match the card charge to the cent so the mismatch check passes.
 * Policy still runs on these items like on any real receipt.
 */
export function demoReceipt(tx: { merchant: string; category: string; amount: number }): DemoReceipt {
  const cents = Math.round(tx.amount * 100);
  const shares = LINES[tx.category] ?? [[tx.merchant, 1]];
  let left = cents;
  const items = shares.map(([name, share], i) => {
    const c = i === shares.length - 1 ? left : Math.round(cents * share);
    left -= c;
    return { name, quantity: 1, price: c / 100, purpose: "work" as const };
  });
  return { merchant: tx.merchant, total: tx.amount, subtotal: tx.amount, tax: 0, tip: null, items };
}
