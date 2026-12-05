import type { ScoreResult, Transaction } from "./types";

// Gemini writes a one-line reason for "unsure" charges only.
// Any failure (no key, package missing, timeout, bad output) -> template reason.

const DEFAULT_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const TIMEOUT_MS = 5000;

export type GenerateFn = (prompt: string) => Promise<string>;

export function buildPrompt(tx: Transaction, result: ScoreResult): string {
  const lines = result.breakdown.map(
    (s) => `- ${s.key}: ${s.value.toFixed(2)} (weight ${s.weight})${s.note ? ` - ${s.note}` : ""}`
  );
  return [
    "You help employees decide if a card charge should be reimbursed as a work expense.",
    "Write ONE short, friendly sentence (max 25 words) explaining why this charge is uncertain,",
    "mentioning the strongest evidence for and against. No preamble, no quotes, no markdown.",
    "",
    `Charge: $${tx.amount.toFixed(2)} at ${tx.merchant} (${tx.category}) on ${tx.timestamp}`,
    `Score: ${result.score} (unsure range 0.4-0.8)`,
    "Signals:",
    ...lines,
  ].join("\n");
}

async function geminiGenerate(prompt: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY not set");
  const mod = await import("@google/generative-ai");
  const genAI = new mod.GoogleGenerativeAI(key);
  const model = genAI.getGenerativeModel({ model: DEFAULT_MODEL });
  const res = await model.generateContent(prompt);
  return res.response.text();
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("gemini timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function cleanLine(text: string): string | null {
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean)
    ?.replace(/^["'*\s]+|["'*\s]+$/g, "");
  if (!line || line.length < 5) return null;
  return line.length > 200 ? line.slice(0, 197) + "..." : line;
}

/**
 * Returns a one-line reason. Calls Gemini only when tier is "unsure";
 * otherwise (or on any error) returns the template reason from scoreTransaction.
 * Pass `generate` to swap the model (used in tests).
 */
export async function explainTransaction(
  tx: Transaction,
  result: ScoreResult,
  opts: { generate?: GenerateFn; timeoutMs?: number } = {}
): Promise<{ reason: string; source: "gemini" | "template" }> {
  if (result.tier !== "unsure") return { reason: result.reason, source: "template" };
  try {
    const gen = opts.generate ?? geminiGenerate;
    const text = await withTimeout(gen(buildPrompt(tx, result)), opts.timeoutMs ?? TIMEOUT_MS);
    const line = cleanLine(text);
    if (line) return { reason: line, source: "gemini" };
  } catch {
    // fall through to template
  }
  return { reason: result.reason, source: "template" };
}
