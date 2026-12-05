import { z } from "zod";
import { geminiJson } from "./gemini";
import { LineItem } from "./types";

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
  | { ok: true; receipt: Receipt }
  | { ok: false; error: string };

const PROMPT = `Read this receipt image and return ONLY JSON:
{
  "merchant": string,
  "total": number | null,
  "subtotal": number | null,
  "tax": number | null,
  "tip": number | null,
  "items": [ { "name": string, "quantity": number, "price": number } ]
}
- "price" is the LINE TOTAL in dollars (quantity already multiplied in).
- Expand abbreviations into readable names when obvious ("BUD LT" -> "Bud Light beer").
- Do NOT include tax, tip, subtotal, total, or payment lines as items.
- Numbers only, no "$".`;

/**
 * Receipt photo -> merchant, totals and line items via Gemini vision.
 * Accepts a Buffer/Uint8Array or a base64 string (data: URLs are fine too).
 */
export async function parseReceipt(
  image: Buffer | Uint8Array | string,
  mimeType = "image/jpeg",
): Promise<ReceiptResult> {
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
    return { ok: true, receipt: parsed.data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
