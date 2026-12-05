// Oasis: privacy layer for personal charges.
//
// A company card sees personal spend too. We only need to know a charge is NOT a work expense, not
// where you were or what you bought. So a charge the scorer calls "personal":
//   - is scored inside an Oasis ROFL app (confidential container in an Intel TDX TEE, app id
//     registered on Sapphire), when OASIS_ROFL_URL is set,
//   - comes back with its details (merchant, location, reason, signals) sealed under a key that only
//     exists inside that attested enclave (rofl-appd key "sealing-v1:<employeeId>"),
//   - lands in the company database redacted: amount + date only (already on the card statement).
// The employee can open their own sealed details; the company can't. The sealed record carries a
// sha256 commitment, so an employee can later prove what was sealed without anyone else reading it.
//
// No OASIS_ROFL_URL: same flow, sealed locally with AES-256-GCM + HKDF (mode "mock", shown as such).
import { createHmac } from "node:crypto";
import { z } from "zod";
import { scoreTransaction } from "@/lib/scoring";
import type { ScoringContext } from "@/lib/scoring/types";
import type { Transaction } from "@/lib/types";
import { Attestation, mockKey, open, PrivateDetails, seal, SealedRecord, type SealedRecord as Sealed } from "./oasis-seal";

export const OASIS_BADGE = { sponsor: "Oasis", label: "Private: scored in Oasis confidential compute" } as const;
export const PRIVATE_MERCHANT = "Personal purchase";
export const PRIVATE_REASON = "Personal. Scored privately in Oasis confidential compute; details sealed to the employee.";

const TIMEOUT_MS = 1500;

export function oasisMode(): "rofl" | "mock" {
  return process.env.OASIS_ROFL_URL ? "rofl" : "mock";
}

export type ScoreLike = { tier: "work" | "unsure" | "personal"; score: number; reason: string; signals: string[] };

export type ConfidentialResult =
  | { tier: "work" | "unsure"; score: number; reason: string; signals: string[]; source: "rofl" | "local" }
  | { tier: "personal"; sealed: Sealed; source: "rofl" | "local" };

const EnclaveScore = z.union([
  z.object({ tier: z.enum(["work", "unsure"]), score: z.number(), reason: z.string(), signals: z.array(z.string()) }),
  z.object({ tier: z.literal("personal"), sealed: SealedRecord }),
]);

/**
 * Score a charge with personal-tier privacy. Work/unsure results are returned in the clear (the
 * company needs them to pay or ask). Personal results only ever leave as a sealed record.
 * Pass `local` if you've already scored in-process: used for the mock and as the enclave fallback.
 */
export async function confidentialScore(tx: Transaction, ctx: ScoringContext, local?: ScoreLike): Promise<ConfidentialResult> {
  const url = process.env.OASIS_ROFL_URL;
  if (url) {
    try {
      const res = await fetch(`${url.replace(/\/$/, "")}/score`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tx, ctx }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`enclave ${res.status}`);
      const r = EnclaveScore.parse(await res.json());
      return { ...r, source: "rofl" };
    } catch (e) {
      console.warn("[oasis] enclave unavailable, sealing locally:", (e as Error).message);
    }
  }
  const s = local ?? scoreTransaction(tx, ctx);
  if (s.tier !== "personal") return { tier: s.tier, score: s.score, reason: s.reason, signals: s.signals, source: "local" };
  return { tier: "personal", sealed: sealLocally(tx, s), source: "local" };
}

/** Local seal (mock mode, enclave fallback, seed history). */
export function sealLocally(tx: Transaction, s: Pick<ScoreLike, "score" | "reason" | "signals">): Sealed {
  const details: PrivateDetails = {
    merchant: tx.merchant,
    category: tx.category,
    lat: tx.lat,
    lng: tx.lng,
    timestamp: tx.timestamp,
    amount: tx.amount,
    score: s.score,
    reason: s.reason,
    signals: s.signals,
  };
  return seal(details, tx.employeeId, mockKey(tx.employeeId), { mode: "mock" });
}

/**
 * Scoring needs the employee's personal history too ("you've never expensed Lyft at 11pm").
 * Mock mode: opens the sealed records with the local key, in memory, for one scoring call. ROFL mode:
 * the app has no key, so it scores with the redacted rows (known limit, see rofl/README.md).
 */
export function unsealHistory<T extends Transaction>(employeeId: string, charges: T[], sealed: { transactionId: string; sealed?: Sealed }[]): T[] {
  if (oasisMode() === "rofl" || !sealed.length) return charges;
  const byTx = new Map(sealed.map((d) => [d.transactionId, d.sealed]));
  const key = mockKey(employeeId);
  return charges.map((t) => {
    const s = byTx.get(t.id);
    if (!s || s.attestation.mode !== "mock") return t;
    try {
      const d = open(s, employeeId, key);
      return { ...t, merchant: d.merchant, category: d.category, lat: d.lat, lng: d.lng };
    } catch {
      return t;
    }
  });
}

/** What the company database keeps for a personal charge: amount + date, nothing that says where or what. */
export function redactTransaction<T extends Transaction>(tx: T): T {
  return { ...tx, merchant: PRIVATE_MERCHANT, category: "personal", lat: 0, lng: 0 };
}

/**
 * Employee-side: open your own sealed charge. ROFL: the enclave decrypts (in production behind the
 * employee's auth, see rofl/README.md). Mock: local key. Never called from company views.
 */
export async function openForEmployee(employeeId: string, sealed: Sealed): Promise<PrivateDetails> {
  const parsed = SealedRecord.parse(sealed);
  const url = process.env.OASIS_ROFL_URL;
  if (parsed.attestation.mode === "rofl" && url) {
    const res = await fetch(`${url.replace(/\/$/, "")}/open`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-employee-token": employeeToken(employeeId) },
      body: JSON.stringify({ employeeId, sealed: parsed }),
      signal: AbortSignal.timeout(TIMEOUT_MS * 2),
    });
    if (!res.ok) throw new Error(`enclave refused (${res.status})`);
    return PrivateDetails.parse(await res.json());
  }
  return open(parsed, employeeId, mockKey(employeeId));
}

/** Demo shortcut (see rofl/README.md): production uses the employee's own session instead. */
function employeeToken(employeeId: string): string {
  const secret = process.env.OASIS_EMPLOYEE_TOKEN_SECRET;
  return secret ? createHmac("sha256", secret).update(employeeId).digest("hex") : "";
}

export function attestationLabel(a: Attestation): string {
  return a.mode === "rofl" ? `ROFL ${a.tee?.toUpperCase() ?? "TEE"}${a.appId ? ` · ${a.appId.slice(0, 14)}…` : ""}` : "mock seal (no enclave configured)";
}
