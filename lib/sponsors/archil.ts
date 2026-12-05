/**
 * Archil adapter: receipt image storage on an Archil disk, decision snapshots for the
 * time machine, and policy backtests / decision replays run inside Archil's serverless
 * exec (a sandbox with the disk mounted at /mnt/archil).
 * Falls back to an in-process mock when ARCHIL_API_KEY / ARCHIL_DISK_ID are missing.
 *
 * Endpoints (from Archil's official `disk` SDK v1.19):
 *   control plane  https://control.green.us-east-1.aws.prod.archil.com   (per region)
 *   objects        https://s3.green.us-east-1.aws.prod.archil.com/{diskId}/{key}   PUT/GET
 *   exec           POST /api/disks/{id}/exec  { command, baseImage? } -> { success, data: { stdout, stderr, exitCode } }
 *   auth           Authorization: Bearer $ARCHIL_API_KEY
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { RUNNER_HASH, RUNNER_JS } from "@/lib/policy/sandbox/runner.generated";
import type { ReplayInput, ReplayJob, SandboxJob } from "@/lib/policy/sandbox/runner";
import { evaluate } from "@/lib/policy/engine";
import type { PolicyResult } from "@/lib/policy/types";
import { runLedger, summarize, type BacktestSummary } from "@/lib/policy/ledger";

const REGION_URLS: Record<string, string> = {
  "aws-us-east-1": "https://control.green.us-east-1.aws.prod.archil.com",
  "aws-us-west-2": "https://control.green.us-west-2.aws.prod.archil.com",
  "aws-eu-west-1": "https://control.green.eu-west-1.aws.prod.archil.com",
  "gcp-us-central1": "https://control.blue.us-central1.gcp.prod.archil.com",
};

const MOUNT = "/mnt/archil";
const PREFIX = "exreim";

export const archilConfigured = () => Boolean(process.env.ARCHIL_API_KEY && process.env.ARCHIL_DISK_ID);

function endpoints() {
  const region = process.env.ARCHIL_REGION || "aws-us-east-1";
  const control = process.env.ARCHIL_BASE_URL || REGION_URLS[region] || REGION_URLS["aws-us-east-1"];
  const s3 = process.env.ARCHIL_S3_BASE_URL || control.replace("://control.", "://s3.");
  return { control, s3, disk: process.env.ARCHIL_DISK_ID ?? "", auth: `Bearer ${process.env.ARCHIL_API_KEY ?? ""}` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!/\b(429|5\d\d)\b|fetch failed|ECONNRESET|timeout|aborted/i.test(String(e)) || i === tries - 1) break;
      await sleep(300 * 2 ** i);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

async function putObject(key: string, body: Uint8Array | string, contentType: string): Promise<void> {
  const { s3, disk, auth } = endpoints();
  await withRetry(async () => {
    const res = await fetch(`${s3}/${disk}/${key.split("/").map(encodeURIComponent).join("/")}`, {
      method: "PUT",
      headers: { Authorization: auth, "Content-Type": contentType },
      body: typeof body === "string" ? body : Buffer.from(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`archil put ${res.status}`);
  });
}

async function getObject(key: string): Promise<Uint8Array | null> {
  const { s3, disk, auth } = endpoints();
  return withRetry(async () => {
    const res = await fetch(`${s3}/${disk}/${key.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`archil get ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  });
}

const ExecEnvelope = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  data: z
    .object({
      stdout: z.string().default(""),
      stderr: z.string().default(""),
      exitCode: z.number().optional(),
      exit_code: z.number().optional(),
    })
    .optional(),
});

async function exec(command: string, timeoutMs = 60_000): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const { control, disk, auth } = endpoints();
  return withRetry(async () => {
    const res = await fetch(`${control}/api/disks/${encodeURIComponent(disk)}/exec`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({ command, ...(process.env.ARCHIL_EXEC_IMAGE ? { baseImage: process.env.ARCHIL_EXEC_IMAGE } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const env = ExecEnvelope.safeParse(await res.json().catch(() => null));
    if (!res.ok || !env.success || !env.data.success || !env.data.data) {
      throw new Error(`archil exec ${res.status}${env.success && env.data.error ? `: ${env.data.error}` : ""}`);
    }
    const d = env.data.data;
    return { stdout: d.stdout, stderr: d.stderr, exitCode: d.exitCode ?? d.exit_code ?? 0 };
  }, 2);
}

// ---------- receipts ----------

export type StoredReceipt = { provider: "archil" | "mock"; key: string; bytes: number; sha256: string };

const memReceipts = globalThis as unknown as { __receipts?: Map<string, { body: Uint8Array; type: string }> };
memReceipts.__receipts ??= new Map();

/** Store a receipt image. Key is content-addressed so re-uploads are idempotent. */
export async function storeReceipt(body: Uint8Array, contentType = "image/jpeg", txId?: string): Promise<StoredReceipt> {
  const sha256 = createHash("sha256").update(body).digest("hex");
  const ext = contentType.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
  const key = `${PREFIX}/receipts/${txId ? `${txId}-` : ""}${sha256.slice(0, 16)}.${ext}`;
  if (archilConfigured()) {
    try {
      await putObject(key, body, contentType);
      return { provider: "archil", key, bytes: body.length, sha256 };
    } catch (e) {
      console.error("[archil] receipt upload failed, kept in memory", e);
    }
  }
  memReceipts.__receipts!.set(key, { body, type: contentType });
  return { provider: "mock", key, bytes: body.length, sha256 };
}

export async function loadReceipt(key: string): Promise<Uint8Array | null> {
  const local = memReceipts.__receipts!.get(key);
  if (local) return local.body;
  if (!archilConfigured()) return null;
  try {
    return await getObject(key);
  } catch (e) {
    console.error("[archil] receipt read failed", e);
    return null;
  }
}

// ---------- sandboxed backtests ----------

const RunnerOutput = z.object({
  ok: z.literal(true),
  ms: z.number(),
  node: z.string().optional(),
  summary: z.custom<BacktestSummary>((v) => typeof v === "object" && v !== null && "paid" in v),
  rows: z.array(z.object({ id: z.string(), status: z.string(), approvedAmount: z.number() })),
});

export type SandboxRun = {
  provider: "archil" | "mock";
  summary: BacktestSummary;
  rows: { id: string; status: string; approvedAmount: number }[];
  /** wall time incl. upload, ms */
  ms: number;
  /** compute time inside the runner, ms */
  computeMs: number;
  runnerHash: string;
  log: string[];
};

/**
 * Upload the bundled engine + job to the disk and run it in Archil's exec sandbox.
 * The sandbox sees the same code the app runs, so results should match the live preview exactly.
 */
export async function runBacktestInSandbox(job: SandboxJob): Promise<SandboxRun> {
  const log: string[] = [];
  const started = Date.now();

  if (archilConfigured()) {
    try {
      const jobJson = JSON.stringify(job);
      const jobId = createHash("sha256").update(jobJson).digest("hex").slice(0, 16);
      const runnerKey = `${PREFIX}/runner-${RUNNER_HASH}.mjs`;
      const jobKey = `${PREFIX}/jobs/${jobId}.json`;
      await Promise.all([putObject(runnerKey, RUNNER_JS, "text/javascript"), putObject(jobKey, jobJson, "application/json")]);
      log.push(`uploaded engine ${RUNNER_HASH} + job ${jobId} (${(jobJson.length / 1024).toFixed(0)} KB) to disk`);
      const out = await exec(`node ${MOUNT}/${runnerKey} ${MOUNT}/${jobKey}`);
      if (out.exitCode !== 0) throw new Error(`runner exited ${out.exitCode}: ${out.stderr.slice(0, 200)}`);
      const parsed = RunnerOutput.safeParse(JSON.parse(out.stdout.trim().split("\n").pop() ?? "{}"));
      if (!parsed.success) throw new Error("runner output failed validation");
      log.push(`ran in Archil sandbox (${parsed.data.node ?? "node"}) in ${parsed.data.ms}ms`);
      return {
        provider: "archil",
        summary: parsed.data.summary,
        rows: parsed.data.rows,
        ms: Date.now() - started,
        computeMs: parsed.data.ms,
        runnerHash: RUNNER_HASH,
        log,
      };
    } catch (e) {
      log.push(`Archil failed (${e instanceof Error ? e.message : String(e)}), ran locally instead`);
    }
  } else {
    log.push("ARCHIL_API_KEY / ARCHIL_DISK_ID not set: ran locally (mock sandbox)");
  }

  const t = Date.now();
  const include = job.include ? new Set(job.include) : null;
  const rows = runLedger(job.charges, {
    rules: job.rules,
    employees: job.employees,
    perDiemRates: job.perDiemRates,
    itemsFor: (tx) => job.items[tx.id],
    include: include ? (tx) => include.has(tx.id) : undefined,
    marketFor: (tx) => job.market?.[tx.id],
  });
  return {
    provider: "mock",
    summary: summarize(rows),
    rows: rows.map((r) => ({ id: r.tx.id, status: r.result.status, approvedAmount: r.result.approvedAmount })),
    ms: Date.now() - started,
    computeMs: Date.now() - t,
    runnerHash: RUNNER_HASH,
    log,
  };
}

// ---------- decision time machine ----------

const memSnapshots = globalThis as unknown as { __snapshots?: Map<string, string> };
memSnapshots.__snapshots ??= new Map();

export type StoredSnapshot = { provider: "archil" | "mock"; key: string; bytes: number; sha256: string };

/** Write one decision snapshot (JSON) to the disk: exreim/decisions/YYYY-MM-DD/<id>.json */
export async function storeSnapshot(id: string, day: string, json: string): Promise<StoredSnapshot> {
  const key = `${PREFIX}/decisions/${day}/${id}.json`;
  const sha256 = createHash("sha256").update(json).digest("hex");
  if (archilConfigured()) {
    try {
      await putObject(key, json, "application/json");
      return { provider: "archil", key, bytes: json.length, sha256 };
    } catch (e) {
      console.error("[archil] snapshot upload failed, kept in memory", e);
    }
  }
  memSnapshots.__snapshots!.set(key, json);
  return { provider: "mock", key, bytes: json.length, sha256 };
}

export async function loadSnapshot(key: string): Promise<string | null> {
  const local = memSnapshots.__snapshots!.get(key);
  if (local) return local;
  if (!archilConfigured()) return null;
  try {
    const body = await getObject(key);
    return body ? new TextDecoder().decode(body) : null;
  } catch (e) {
    console.error("[archil] snapshot read failed", e);
    return null;
  }
}

const isPolicyResult = (v: unknown): v is PolicyResult =>
  typeof v === "object" && v !== null && "approvedAmount" in v && "status" in v && "excluded" in v;
const ReplayOutput = z.object({
  ok: z.literal(true),
  ms: z.number(),
  node: z.string().optional(),
  replays: z.array(z.object({ id: z.string(), result: z.custom<PolicyResult>(isPolicyResult) })),
});

export type ReplayRun = {
  provider: "archil" | "mock";
  replays: { id: string; result: PolicyResult }[];
  ms: number;
  computeMs: number;
  runnerHash: string;
  log: string[];
};

/** Re-run stored decisions through the bundled engine inside an Archil sandbox. Never throws. */
export async function replayInSandbox(decisions: ReplayInput[]): Promise<ReplayRun> {
  const log: string[] = [];
  const started = Date.now();
  if (archilConfigured()) {
    try {
      const job: ReplayJob = { mode: "replay", decisions };
      const jobJson = JSON.stringify(job);
      const jobId = createHash("sha256").update(jobJson).digest("hex").slice(0, 16);
      const runnerKey = `${PREFIX}/runner-${RUNNER_HASH}.mjs`;
      const jobKey = `${PREFIX}/replays/${jobId}.json`;
      await Promise.all([putObject(runnerKey, RUNNER_JS, "text/javascript"), putObject(jobKey, jobJson, "application/json")]);
      log.push(`uploaded engine ${RUNNER_HASH} + replay job ${jobId} to disk`);
      const out = await exec(`node ${MOUNT}/${runnerKey} ${MOUNT}/${jobKey}`);
      if (out.exitCode !== 0) throw new Error(`runner exited ${out.exitCode}: ${out.stderr.slice(0, 200)}`);
      const parsed = ReplayOutput.safeParse(JSON.parse(out.stdout.trim().split("\n").pop() ?? "{}"));
      if (!parsed.success) throw new Error("replay output failed validation");
      log.push(`replayed in Archil sandbox (${parsed.data.node ?? "node"}) in ${parsed.data.ms}ms`);
      return { provider: "archil", replays: parsed.data.replays, ms: Date.now() - started, computeMs: parsed.data.ms, runnerHash: RUNNER_HASH, log };
    } catch (e) {
      log.push(`Archil failed (${e instanceof Error ? e.message : String(e)}), replayed locally instead`);
    }
  } else {
    log.push("ARCHIL_API_KEY / ARCHIL_DISK_ID not set: replayed locally (mock sandbox)");
  }
  const t = Date.now();
  const replays = decisions.map((d) => ({ id: d.id, result: evaluate(d.tx, d.items ?? undefined, d.rules, d.ctx) }));
  return { provider: "mock", replays, ms: Date.now() - started, computeMs: Date.now() - t, runnerHash: RUNNER_HASH, log };
}
