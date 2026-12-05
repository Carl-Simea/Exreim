// Google Gemini adapter. Real model when GEMINI_API_KEY is set, otherwise a deterministic mock
// so the demo never crashes. Callers must validate output (zod) - this returns raw text.

export const GEMINI_BADGE = { sponsor: "Google Gemini", label: "Powered by Gemini" } as const;

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

type GenOpts = { model?: string; json?: boolean };

export async function geminiGenerate(prompt: string, opts: GenOpts = {}): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return geminiMock(prompt);
  const { GoogleGenerativeAI } = await import("@google/generative-ai");
  const model = new GoogleGenerativeAI(key).getGenerativeModel({
    model: opts.model ?? MODEL,
    generationConfig: opts.json === false ? undefined : { responseMimeType: "application/json", temperature: 0.3 },
  });
  const res = await model.generateContent(prompt);
  return res.response.text();
}

// Mock: echoes the strongest "for" and "against" evidence lines from the prompt as a sentence.
export function geminiMock(prompt: string): string {
  const ev = [...prompt.matchAll(/^- \w+: ([\d.]+) \((.+)\)$/gm)].map((m) => ({ v: Number(m[1]), d: m[2] }));
  const pro = ev.filter((e) => e.v >= 0.5).sort((a, b) => b.v - a.v)[0];
  const con = ev.filter((e) => e.v < 0.5)[0];
  const s = pro && con ? `${pro.d}, but ${con.d}.` : pro ? `${pro.d}, but nothing else confirms it.` : "Not much evidence either way.";
  return JSON.stringify({ reason: s.charAt(0).toUpperCase() + s.slice(1) });
}
