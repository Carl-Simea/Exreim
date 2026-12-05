import { GoogleGenerativeAI, type Part } from "@google/generative-ai";

/** Model is overridable so we can swap without a code change. */
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

/**
 * Send a prompt (plus optional image parts) to Gemini in JSON mode and
 * return the parsed JSON. Throws on missing key, timeout, or non-JSON output.
 */
export async function geminiJson(
  prompt: string,
  extraParts: Part[] = [],
  timeoutMs = 20_000,
): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY not set");

  const model = new GoogleGenerativeAI(key).getGenerativeModel({
    model: GEMINI_MODEL,
    generationConfig: { responseMimeType: "application/json", temperature: 0 },
  });

  const result = await model.generateContent(
    [{ text: prompt }, ...extraParts],
    { timeout: timeoutMs },
  );
  const text = result.response.text();
  return JSON.parse(stripFences(text));
}

function stripFences(s: string): string {
  const t = s.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}
