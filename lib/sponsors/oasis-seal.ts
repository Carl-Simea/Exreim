// Sealing primitives shared by the app (mock mode) and the ROFL enclave service (rofl/server.ts).
// AES-256-GCM, one key per employee. Inside ROFL the key comes from rofl-appd
// (POST /rofl/v1/keys/generate, key_id "sealing-v1:<employeeId>"): it only exists inside an attested
// instance of our app, so nobody outside the TEE can derive it, including us. The mock derives the
// same-shaped key with HKDF from OASIS_SEAL_SECRET so the rest of the app is identical.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";

export const SEAL_VERSION = 1;
export const keyIdFor = (employeeId: string) => `sealing-v1:${employeeId}`;

/** What stays private for a personal charge. */
export const PrivateDetails = z.object({
  merchant: z.string(),
  category: z.string(),
  lat: z.number(),
  lng: z.number(),
  timestamp: z.string(),
  amount: z.number(),
  score: z.number(),
  reason: z.string(),
  signals: z.array(z.string()),
});
export type PrivateDetails = z.infer<typeof PrivateDetails>;

export const Attestation = z.object({
  /** rofl = sealed inside an Oasis ROFL TEE; mock = local AES-GCM stand-in (no key set / dev) */
  mode: z.enum(["rofl", "mock"]),
  /** ROFL app id (rofl1...) the enclave attested as */
  appId: z.string().optional(),
  tee: z.enum(["tdx", "sgx"]).optional(),
  /** network the app id is registered on */
  network: z.string().optional(),
});
export type Attestation = z.infer<typeof Attestation>;

export const SealedRecord = z.object({
  v: z.literal(SEAL_VERSION),
  alg: z.literal("AES-256-GCM"),
  keyId: z.string(),
  iv: z.string(),
  ct: z.string(),
  tag: z.string(),
  /** sha256 of the plaintext: lets the employee later prove what was sealed without us ever reading it */
  commitment: z.string(),
  sealedAt: z.string(),
  attestation: Attestation,
});
export type SealedRecord = z.infer<typeof SealedRecord>;

const canonical = (d: PrivateDetails) => JSON.stringify(PrivateDetails.parse(d), Object.keys(d).sort());

export function commitmentOf(d: PrivateDetails): string {
  return createHash("sha256").update(canonical(d)).digest("hex");
}

/** Mock key: HKDF(secret, salt, keyId). Same 32-byte shape rofl-appd's raw-256 keys have. */
export function mockKey(employeeId: string, secret = process.env.OASIS_SEAL_SECRET || "dev-only-oasis-seal-secret"): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "oasis-rofl-mock", keyIdFor(employeeId), 32));
}

export function seal(details: PrivateDetails, employeeId: string, key: Buffer, attestation: Attestation, now = new Date()): SealedRecord {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(keyIdFor(employeeId)));
  const ct = Buffer.concat([cipher.update(canonical(details), "utf8"), cipher.final()]);
  return {
    v: SEAL_VERSION,
    alg: "AES-256-GCM",
    keyId: keyIdFor(employeeId),
    iv: iv.toString("base64"),
    ct: ct.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    commitment: commitmentOf(details),
    sealedAt: now.toISOString(),
    attestation,
  };
}

/** Throws if the key is wrong, the blob was tampered with, or it was sealed for someone else. */
export function open(sealed: SealedRecord, employeeId: string, key: Buffer): PrivateDetails {
  if (sealed.keyId !== keyIdFor(employeeId)) throw new Error("sealed for a different employee");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  d.setAAD(Buffer.from(sealed.keyId));
  d.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const plain = Buffer.concat([d.update(Buffer.from(sealed.ct, "base64")), d.final()]).toString("utf8");
  const details = PrivateDetails.parse(JSON.parse(plain));
  if (commitmentOf(details) !== sealed.commitment) throw new Error("commitment mismatch");
  return details;
}
