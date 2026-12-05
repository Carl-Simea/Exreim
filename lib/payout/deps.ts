// Everything agent C talks to that isn't its own code goes through here, so tests can swap
// in fakes (in-memory db, fake receipt parser, fake media fetch) without module mocking.
import type { Db } from "mongodb";
import { collections, getDb, type Collections } from "@/lib/db";
import { parseReceipt, type ReceiptResult } from "@/lib/policy/receipt";
import { getActiveRules } from "@/lib/policy/store";
import { checkPolicy } from "@/lib/policy/check";
import type { LineItem, PolicyResult, PolicyRules, PolicyTx } from "@/lib/policy/types";

export type Deps = {
  collections: () => Promise<Collections>;
  db: () => Promise<Db>;
  parseReceipt: (image: Buffer, mimeType: string) => Promise<ReceiptResult>;
  getActiveRules: () => Promise<PolicyRules>;
  /** agent D's live policy check: active rules + the employee's recent paid charges (daily/trip totals, per diem) */
  checkPolicy: (tx: PolicyTx, items?: LineItem[]) => Promise<PolicyResult>;
  /** download an MMS attachment from Twilio */
  fetchMedia: (url: string) => Promise<{ data: Buffer; mimeType: string }>;
  now: () => Date;
};

async function twilioMedia(url: string) {
  const sid = process.env.TWILIO_SID;
  const token = process.env.TWILIO_TOKEN;
  const headers: Record<string, string> = {};
  if (sid && token) headers.Authorization = `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok) throw new Error(`media download failed: ${res.status}`);
  const mimeType = res.headers.get("content-type")?.split(";")[0] ?? "image/jpeg";
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > 10 * 1024 * 1024) throw new Error("receipt image too large");
  return { data, mimeType };
}

const defaults: Deps = {
  collections,
  db: getDb,
  parseReceipt: (image, mimeType) => parseReceipt(image, mimeType),
  getActiveRules,
  checkPolicy: (tx, items) => checkPolicy(tx, items),
  fetchMedia: twilioMedia,
  now: () => new Date(),
};

export const deps: Deps = { ...defaults };

/** tests only */
export function setDeps(overrides: Partial<Deps>) {
  Object.assign(deps, overrides);
}
export function resetDeps() {
  Object.assign(deps, defaults);
}
