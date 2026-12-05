// Confidential scoring service. Runs as an Oasis ROFL app: a container inside an Intel TDX TEE whose
// image hash is registered on Sapphire (see rofl.yaml). The app talks to it via OASIS_ROFL_URL.
//
//   POST /score  { tx, ctx }            -> work/unsure in the clear, personal as a sealed record
//   POST /open   { employeeId, sealed } -> the employee's own details (needs their token)
//   GET  /health                        -> { ok, appId }
//
// Sealing keys come from rofl-appd (POST /rofl/v1/keys/generate over /run/rofl-appd.sock). The key for
// "sealing-v1:<employeeId>" is deterministic for this app id, so it survives restarts and redeploys,
// and it is only handed to attested instances of this exact app. Outside the TEE nobody can derive it.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { scoreTransaction } from "../lib/scoring";
import type { ScoringContext } from "../lib/scoring/types";
import type { Transaction } from "../lib/types";
import { keyIdFor, open, seal, SealedRecord, type Attestation } from "../lib/sponsors/oasis-seal";

const SOCKET = process.env.ROFL_APPD_SOCKET ?? "/run/rofl-appd.sock";
const PORT = Number(process.env.PORT ?? 8080);
const MAX_BODY = 1_000_000;

/** Call rofl-appd over its unix socket. */
function appd<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = request(
      { socketPath: SOCKET, path, method, headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {} },
      (res) => {
        let data = "";
        res.on("data", (c: Buffer) => (data += c.toString()));
        res.on("end", () => {
          if ((res.statusCode ?? 500) >= 400) return reject(new Error(`rofl-appd ${path} ${res.statusCode}: ${data}`));
          try {
            resolve((data.startsWith("{") || data.startsWith("[") ? JSON.parse(data) : data) as T);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const keys = new Map<string, Buffer>();
async function sealingKey(employeeId: string): Promise<Buffer> {
  const id = keyIdFor(employeeId);
  const cached = keys.get(id);
  if (cached) return cached;
  const r = await appd<{ key: string }>("POST", "/rofl/v1/keys/generate", { key_id: id, kind: "raw-256" });
  const key = Buffer.from(r.key.replace(/^0x/, ""), "hex");
  if (key.length !== 32) throw new Error("unexpected key length from rofl-appd");
  keys.set(id, key);
  return key;
}

let appId: string | undefined;
async function attestation(): Promise<Attestation> {
  appId ??= String(await appd<string>("GET", "/rofl/v1/app/id")).trim();
  return { mode: "rofl", appId, tee: "tdx", network: process.env.OASIS_NETWORK ?? "testnet" };
}

/**
 * Employee auth for /open. Demo: HMAC(EMPLOYEE_TOKEN_SECRET, employeeId), secret set with
 * `oasis rofl secret set`. Production: verify the employee's own session (OIDC / passkey) here, so
 * the company server can never ask for a decryption on someone's behalf.
 */
function authorized(req: IncomingMessage, employeeId: string): boolean {
  const secret = process.env.EMPLOYEE_TOKEN_SECRET;
  if (!secret) return false;
  const want = createHmac("sha256", secret).update(employeeId).digest();
  const got = Buffer.from(String(req.headers["x-employee-token"] ?? ""), "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

const ScoreBody = z.object({ tx: z.record(z.string(), z.unknown()), ctx: z.record(z.string(), z.unknown()) });
const OpenBody = z.object({ employeeId: z.string().min(1).max(100), sealed: SealedRecord });

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, appId: (await attestation()).appId });

    if (req.method === "POST" && req.url === "/score") {
      const body = ScoreBody.parse(await readJson(req));
      const tx = body.tx as unknown as Transaction;
      const s = scoreTransaction(tx, body.ctx as unknown as ScoringContext);
      if (s.tier !== "personal") return send(res, 200, { tier: s.tier, score: s.score, reason: s.reason, signals: s.signals });
      const sealed = seal(
        { merchant: tx.merchant, category: tx.category, lat: tx.lat, lng: tx.lng, timestamp: tx.timestamp, amount: tx.amount, score: s.score, reason: s.reason, signals: s.signals },
        tx.employeeId,
        await sealingKey(tx.employeeId),
        await attestation(),
      );
      // nothing about a personal charge is logged
      return send(res, 200, { tier: "personal", sealed });
    }

    if (req.method === "POST" && req.url === "/open") {
      const body = OpenBody.parse(await readJson(req));
      if (!authorized(req, body.employeeId)) return send(res, 401, { error: "not your charge" });
      return send(res, 200, open(body.sealed, body.employeeId, await sealingKey(body.employeeId)));
    }

    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, 400, { error: e instanceof Error ? e.message : "bad request" });
  }
}).listen(PORT, () => console.log(`rofl scorer listening on :${PORT}`));
