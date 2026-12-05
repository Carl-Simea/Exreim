import { GoogleGenerativeAI, type Part } from "@google/generative-ai";

/**
 * Gemini (Google DeepMind) adapter for the policy module: policy compiler + receipt vision.
 * JSON mode, temperature 0, timeout, 2 retries on transient errors.
 * Callers validate the output with zod and fall back when the key is missing or the call fails.
 */

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

export class GeminiUnavailable extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function transient(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /\b(429|500|502|503|504)\b|timeout|timed out|ECONNRESET|fetch failed|overloaded/i.test(msg);
}

/** Prompt (+ optional image parts) -> parsed JSON. Throws GeminiUnavailable if no key. */
export async function geminiJson(prompt: string, extraParts: Part[] = [], timeoutMs = 20_000): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiUnavailable("GEMINI_API_KEY not set");

  const model = new GoogleGenerativeAI(key).getGenerativeModel({
    model: GEMINI_MODEL,
    generationConfig: { responseMimeType: "application/json", temperature: 0 },
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await model.generateContent([{ text: prompt }, ...extraParts], { timeout: timeoutMs });
      return JSON.parse(stripFences(result.response.text()));
    } catch (e) {
      lastErr = e;
      if (!transient(e) || attempt === 2) break;
      await sleep(400 * 2 ** attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function stripFences(s: string): string {
  const t = s.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}
