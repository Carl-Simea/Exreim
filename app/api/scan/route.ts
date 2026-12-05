/**
 * POST /api/scan: a receipt photo in, a policy verdict out.
 * Gemini vision reads merchant, date, line items and total; then the existing checkPolicy() decides
 * per line. Never throws: any failure (no key, timeout, bad JSON, bad image) is { ok: false, error }.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { geminiConfigured } from "@/lib/sponsors/gemini";
import { checkPolicy } from "@/lib/policy/check";
import { itemVerdicts } from "@/lib/policy/verdicts";
import type { LineItem } from "@/lib/policy/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const GEMINI_TIMEOUT_MS = 8000;
const MAX_BYTES = 8 * 1024 * 1024;
const READ_FAIL = "Couldn't read that, try again.";

const Upload = z.object({
  type: z.string().regex(/^image\//, "that's not an image"),
  size: z.number().int().positive().max(MAX_BYTES, "that photo is too big (8 MB max)"),
});

const Read = z.object({
  merchant: z.string().trim().min(1),
  date: z.string().nullish(),
  category: z.string().nullish(),
  items: z.array(z.object({ name: z.string().trim().min(1), price: z.coerce.number().finite(), quantity: z.coerce.number().positive().nullish() })).max(60),
  total: z.coerce.number().finite().nonnegative(),
});
type Read = z.infer<typeof Read>;

const GeminiReply = z.object({
  candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }) })).min(1),
});

const PROMPT = `You read a photo of a purchase receipt. Reply with JSON only:
{"merchant": string, "date": "YYYY-MM-DD" or null, "category": one of "restaurant","coffee","grocery","pharmacy","office_supplies","hotel","airfare","rideshare","fuel","subscription","retail","other",
 "items": [{"name": string, "quantity": number, "price": number}], "total": number}
- price is the line total in dollars (quantity already applied), no currency symbols
- leave out subtotal, tax, tip and total lines from items
- total is the final amount charged, including tax and tip
- if the image is not a receipt, reply {"merchant":"","items":[],"total":0}`;

async function readReceipt(bytes: Buffer, mime: string): Promise<Read | null> {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const base = process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), GEMINI_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: ctl.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mime, data: bytes.toString("base64") } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    if (!res.ok) {
      console.warn("[scan] gemini http", res.status);
      return null;
    }
    const reply = GeminiReply.safeParse(await res.json());
    if (!reply.success) return null;
    const text = reply.data.candidates[0].content.parts.map((p) => p.text ?? "").join("");
    const parsed = Read.safeParse(JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()));
    if (!parsed.success) {
      console.warn("[scan] gemini output failed validation", parsed.error.issues[0]?.message);
      return null;
    }
    return parsed.data;
  } catch (err) {
    console.warn("[scan] gemini failed", ctl.signal.aborted ? "timeout" : err instanceof Error ? err.message : "unknown");
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const fail = (error: string, status = 200) => NextResponse.json({ ok: false as const, error }, { status });

export async function POST(req: Request) {
  try {
    const form = await req.formData().catch(() => null);
    const file = form?.get("image");
    if (!(file instanceof File)) return fail("No photo came through, try again.", 400);
    const up = Upload.safeParse({ type: file.type, size: file.size });
    if (!up.success) return fail(`${up.error.issues[0]?.message ?? "bad photo"}, try again.`, 400);
    if (!geminiConfigured()) return fail(`${READ_FAIL} (receipt reading isn't set up on this server)`);

    const read = await readReceipt(Buffer.from(await file.arrayBuffer()), file.type);
    if (!read || read.items.length === 0 || !read.merchant) return fail(READ_FAIL);

    const items: LineItem[] = read.items.map((i) => ({ name: i.name, price: Math.round(i.price * 100) / 100, quantity: i.quantity ?? 1 }));
    const date = read.date && /^\d{4}-\d{2}-\d{2}$/.test(read.date) && !Number.isNaN(Date.parse(read.date)) ? read.date : null;
    const timestamp = date ? `${date}T12:00:00-05:00` : new Date().toISOString();
    const result = await checkPolicy({ merchant: read.merchant, amount: read.total, category: read.category ?? undefined, timestamp }, items);
    const lines = itemVerdicts(items, result).map((v) => ({ name: v.label, price: v.price, covered: v.verdict === "approved", held: v.verdict === "held", reason: v.reason }));
    const decision = { merchant: read.merchant, total: read.total, approved: result.approvedAmount, status: result.status, lines: lines.length };
    console.log("[scan] decision", JSON.stringify(decision));

    return NextResponse.json({
      ok: true as const,
      receipt: { merchant: read.merchant, date, total: read.total },
      lines,
      approved: result.approvedAmount,
      status: result.status,
      reason: result.reason,
    });
  } catch (err) {
    console.error("[scan] unexpected", err instanceof Error ? err.message : err);
    return fail(READ_FAIL);
  }
}
