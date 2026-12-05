// Cognee adapter: long-term memory of each employee's habits and Y/N answers.
// Each answer is added as a small text record to a per-employee dataset and cognified into the graph;
// scoring reads the records back (exact JSON lines) to drive the learning signal.
// No COGNEE_API_KEY -> callers use Mongo / in-process memory instead (see lib/scoring/memory.ts).
import { z } from "zod";

export const COGNEE_BADGE = { sponsor: "Cognee", label: "Learns your habits with Cognee" } as const;

const BASE = (process.env.COGNEE_API_URL || "https://api.cognee.ai").replace(/\/$/, "");

export function cogneeConfigured(): boolean {
  return Boolean(process.env.COGNEE_API_KEY);
}

export const CogneeFeedback = z.object({
  employeeId: z.string(),
  merchant: z.string(),
  answer: z.enum(["Y", "N"]),
  timestamp: z.string(),
  transactionId: z.string().optional(),
  amount: z.number().optional(),
});
export type CogneeFeedback = z.infer<typeof CogneeFeedback>;

function headers(json: boolean): Record<string, string> {
  const h: Record<string, string> = { "X-Api-Key": process.env.COGNEE_API_KEY ?? "" };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

export function datasetFor(employeeId: string): string {
  return `reimburse_feedback_${employeeId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

async function call(path: string, init: RequestInit, timeoutMs = 4000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(`${BASE}${path}`, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function cogneeRemember(ev: CogneeFeedback): Promise<void> {
  const habit = `${ev.employeeId} marked a $${ev.amount?.toFixed(2) ?? "?"} charge at ${ev.merchant} as ${ev.answer === "Y" ? "work" : "personal"}`;
  const line = `FEEDBACK ${JSON.stringify(ev)} | ${habit}`;
  const form = new FormData();
  form.append("data", new Blob([line], { type: "text/plain" }), `${ev.transactionId ?? Date.now()}.txt`);
  form.append("datasetName", datasetFor(ev.employeeId));
  const res = await call("/api/v1/add", { method: "POST", headers: headers(false), body: form });
  if (!res.ok) throw new Error(`cognee add ${res.status}`);
  // build the graph in the background; the SMS reply shouldn't wait on it
  void call("/api/v1/cognify", { method: "POST", headers: headers(true), body: JSON.stringify({ datasets: [datasetFor(ev.employeeId)] }) }, 15000).catch(
    () => undefined
  );
}

export async function cogneeRecall(employeeId: string): Promise<CogneeFeedback[]> {
  const res = await call("/api/v1/search", {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({ searchType: "CHUNKS", query: `FEEDBACK ${employeeId}`, datasets: [datasetFor(employeeId)], topK: 200 }),
  });
  if (!res.ok) throw new Error(`cognee search ${res.status}`);
  return parseFeedbackLines(await res.text(), employeeId);
}

/** Pulls `FEEDBACK {...}` JSON records out of whatever shape the search returns; zod-validated. */
export function parseFeedbackLines(text: string, employeeId: string): CogneeFeedback[] {
  const out: CogneeFeedback[] = [];
  const unescaped = text.replace(/\\"/g, '"');
  for (const m of unescaped.matchAll(/FEEDBACK (\{[^{}]*\})/g)) {
    try {
      const parsed = CogneeFeedback.safeParse(JSON.parse(m[1]));
      if (parsed.success && parsed.data.employeeId === employeeId) out.push(parsed.data);
    } catch {
      /* skip malformed chunk */
    }
  }
  return out;
}
