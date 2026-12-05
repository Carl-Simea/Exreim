import { z } from "zod";
import { geminiConfigured, geminiJson } from "./gemini";
import { LineItem } from "./types";

/**
 * Receipt photo -> merchant, totals and line items via Gemini vision.
 * Vision only READS the receipt (names, prices, a work/personal guess per line).
 * It never decides money: lib/policy/engine does every calculation.
 */

export const Receipt = z.object({
  merchant: z.string().default("Unknown merchant"),
  /** grand total in dollars, null if unreadable */
  total: z.number().nullable().default(null),
  subtotal: z.number().nullable().default(null),
  tax: z.number().nullable().default(null),
  tip: z.number().nullable().default(null),
  items: z.array(LineItem).default([]),
});
export type Receipt = z.infer<typeof Receipt>;

export type ReceiptResult =
  | { ok: true; receipt: Receipt; source?: "gemini" | "mock"; warnings?: string[] }
  | { ok: false; error: string };

const PROMPT = `Read this receipt image and return ONLY JSON:
{
  "merchant": string,
  "total": number | null,
  "subtotal": number | null,
  "tax": number | null,
  "tip": number | null,
  "items": [ { "name": string, "quantity": number, "price": number, "purpose": "work" | "personal" | "unclear" } ]
}
- "price" is the LINE TOTAL in dollars (quantity already multiplied in).
- Expand abbreviations into readable names when obvious ("BUD LT" -> "Bud Light beer", "CHRMN UL 12" -> "Charmin Ultra toilet paper 12pk").
- Do NOT include tax, tip, subtotal, total, discounts-only or payment lines as items.
- "purpose": your guess whether an employee buying this for the OFFICE or a work trip makes sense.
  Office/cleaning/paper/batteries/team food = "work". Shampoo, cosmetics, candy for one person, vitamins, prescriptions = "personal". Unsure = "unclear".
- Numbers only, no "$".`;

const MOCK: Receipt = {
  merchant: "CVS Pharmacy",
  total: 33.66,
  subtotal: 31.68,
  tax: 1.98,
  tip: null,
  items: [
    { name: "Charmin Ultra Soft Toilet Paper 12pk", quantity: 1, price: 14.2, purpose: "work" },
    { name: "Head & Shoulders Shampoo", quantity: 1, price: 6.49, purpose: "personal" },
    { name: "Copy Paper 500 sheets", quantity: 1, price: 10.99, purpose: "work" },
  ],
};

/** Accepts a Buffer/Uint8Array or a base64 string (data: URLs are fine too). */
export async function parseReceipt(image: Buffer | Uint8Array | string, mimeType = "image/jpeg"): Promise<ReceiptResult> {
  if (!geminiConfigured()) {
    return { ok: true, receipt: MOCK, source: "mock", warnings: ["GEMINI_API_KEY not set: returned a sample receipt"] };
  }
  try {
    let data: string;
    if (typeof image === "string") {
      const m = image.match(/^data:([^;]+);base64,([\s\S]*)$/);
      if (m) {
        mimeType = m[1];
        data = m[2];
      } else {
        data = image;
      }
    } else {
      data = Buffer.from(image).toString("base64");
    }

    const raw = await geminiJson(PROMPT, [{ inlineData: { mimeType, data } }], 30_000);
    const parsed = Receipt.safeParse(raw);
    if (!parsed.success) return { ok: false, error: `invalid receipt json: ${parsed.error.message}` };
    return { ok: true, receipt: parsed.data, source: "gemini", warnings: sanityCheck(parsed.data) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Code double-checks what vision read: items should add up to the subtotal/total. */
export function sanityCheck(r: Receipt): string[] {
  const out: string[] = [];
  const sum = Math.round(r.items.reduce((s, i) => s + i.price, 0) * 100) / 100;
  const target = r.subtotal ?? (r.total != null ? r.total - (r.tax ?? 0) - (r.tip ?? 0) : null);
  if (target != null && Math.abs(sum - target) > Math.max(0.05, target * 0.02)) {
    out.push(`Line items add up to $${sum.toFixed(2)} but the receipt says $${target.toFixed(2)}.`);
  }
  if (r.items.length === 0) out.push("No line items could be read.");
  return out;
}
