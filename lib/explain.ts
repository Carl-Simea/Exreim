// Gemini writes a one-sentence "why" for UNSURE charges only.
// It never changes the score or bucket — the rules decide money.
import { formatTime } from "./time";
import type { Charge, MerchantInfo } from "./types";
import type { Score } from "./score";

function fallback(merchant: MerchantInfo, s: Score) {
  const plus = s.reasons.filter((r) => r.startsWith("+")).map((r) => r.replace(/^\+\S+ /, ""));
  const minus = s.reasons.filter((r) => r.startsWith("-")).map((r) => r.replace(/^-\S+ /, ""));
  return `${merchant.name} looks work-related (${plus.join("; ") || "no strong work signal"}) but ${
    minus.join("; ") || "the signals are mixed"
  }, so please confirm.`;
}

export async function explainUnsure(charge: Charge, merchant: MerchantInfo, s: Score): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fallback(merchant, s);

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const prompt = [
    "You help an expense assistant text an employee about a card charge it is unsure about.",
    "Write ONE short, friendly sentence (max 30 words) explaining why the charge might or might not be a work expense.",
    "Use only the facts below. Do not say whether it will be reimbursed and do not invent details.",
    "",
    `Merchant: ${merchant.name} (${merchant.category})`,
    `Amount: $${charge.amount.toFixed(2)} at ${formatTime(charge.timestamp)} on ${charge.timestamp.slice(0, 10)}`,
    charge.receipt ? `Receipt: ${charge.receipt.items.map((i) => `${i.name} $${i.amount}`).join(", ")}` : "",
    `Rule score: ${s.score} (unsure). Clues:`,
    ...s.reasons.map((r) => `- ${r}`),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 1024 }, // headroom: "thinking" models spend tokens before answering
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json: any = await res.json();
    const text: string | undefined = json?.candidates?.[0]?.content?.parts
      ?.map((p: any) => p.text ?? "")
      .join("")
      .trim();
    if (!text) throw new Error("Gemini returned no text");
    return text.replace(/\s+/g, " ");
  } catch (err) {
    console.warn("[explain] Gemini failed, using template:", (err as Error).message);
    return fallback(merchant, s);
  }
}
