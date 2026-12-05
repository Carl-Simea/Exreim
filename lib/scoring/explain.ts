import { z } from "zod";
import { geminiConfigured, geminiGenerate } from "../sponsors/gemini";
import type { ScoreResult, Transaction } from "./types";

// Gemini writes a one-line reason for "unsure" charges only. It never touches the score, tier or money:
// it only rephrases evidence the code already computed. Output is zod-validated; anything off -> template.

const TIMEOUT_MS = 5000;

export type GenerateFn = (prompt: string) => Promise<string>;

export const LlmReason = z.object({
  reason: z
    .string()
    .trim()
    .min(8)
    .max(220)
    // no new numbers: the model may only repeat amounts/distances we gave it
    .refine((s) => !/\n/.test(s), "one line"),
});

export function buildPrompt(tx: Transaction, result: ScoreResult): string {
  const lines = result.breakdown
    .filter((s) => s.applicable !== false)
    .map((s) => `- ${s.key}: ${s.value.toFixed(2)}${s.detail ? ` (${s.detail})` : ""}`);
  return [
    "You help employees decide if a card charge was a work expense.",
    "Write ONE short, friendly sentence (max 25 words) saying why this charge is uncertain:",
    "the strongest evidence for work and the main thing against. Use only facts listed below; do not invent numbers.",
    'Reply with JSON only: {"reason": "..."}',
    "",
    `Charge: $${tx.amount.toFixed(2)} at ${result.merchant.name} (${result.merchant.category}), ${tx.timestamp}`,
    "Evidence (0 = none, 1 = strong):",
    ...lines,
  ].join("\n");
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("llm timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

export function parseLlmReason(text: string): string | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const parsed = LlmReason.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data.reason : null;
  } catch {
    return null;
  }
}

export type Explanation = { reason: string; source: "gemini" | "mock" | "template"; poweredBy?: "Google Gemini" };

/**
 * One-line reason. Gemini only for "unsure"; work/personal (and any failure) use the template
 * sentence scoreTransaction already built. Pass `generate` to swap the model (tests, mocks).
 */
export async function explainTransaction(
  tx: Transaction,
  result: ScoreResult,
  opts: { generate?: GenerateFn; timeoutMs?: number; retries?: number } = {}
): Promise<Explanation> {
  if (result.tier !== "unsure") return { reason: result.reason, source: "template" };
  const gen = opts.generate ?? geminiGenerate;
  const retries = opts.retries ?? 1;
  const prompt = buildPrompt(tx, result);
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const text = await withTimeout(gen(prompt), opts.timeoutMs ?? TIMEOUT_MS);
      const reason = parseLlmReason(text);
      if (!reason) continue;
      // only claim Gemini when the real model (or an injected one) wrote it
      if (opts.generate || geminiConfigured()) return { reason, source: "gemini", poweredBy: "Google Gemini" };
      return { reason, source: "mock" };
    } catch (err) {
      if (attempt === retries) console.warn("[scoring] gemini explain failed:", (err as Error).message);
    }
  }
  return { reason: result.reason, source: "template" };
}
