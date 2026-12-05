// MongoDB Atlas adapter for scoring: shared serverless-safe client + Atlas Vector Search on merchant names.
// Messy descriptors ("WHOLEFDS SFO") are embedded as character trigrams and matched against known merchants
// with $vectorSearch. No MONGODB_URI -> same search runs in memory over the built-in merchant table.
import type { Db, Document } from "mongodb";

export const MONGODB_BADGE = { sponsor: "MongoDB", label: "Merchant match by MongoDB Atlas Vector Search" } as const;

export const MERCHANT_COLLECTION = process.env.MERCHANT_COLLECTION || "merchants";
export const MERCHANT_VECTOR_INDEX = process.env.MERCHANT_VECTOR_INDEX || "merchant_name_vector";
export const EMBED_DIMS = 256;

// Same globalThis slot as agent A's lib/db.ts, so a warm lambda reuses one pool.
const g = globalThis as unknown as { _mongoClient?: Promise<import("mongodb").MongoClient> };

export function mongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI);
}

export async function getDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  try {
    if (!g._mongoClient) {
      const { MongoClient } = await import("mongodb");
      g._mongoClient = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 3000 }).connect();
    }
    const client = await g._mongoClient;
    const fromUri = client.options.dbName;
    return client.db(fromUri && fromUri !== "test" ? fromUri : "reimburse");
  } catch (err) {
    g._mongoClient = undefined; // let the next request retry instead of caching a failed connect
    console.warn("[mongodb] unavailable:", (err as Error).message);
    return null;
  }
}

// ---------- embeddings ----------

const ABBREV: [RegExp, string][] = [
  [/\bwholefds\b/g, "whole foods"],
  [/\bmktp\b/g, "marketplace"],
  [/\bintl\b/g, "international"],
  [/\brest\b/g, "restaurant"],
  [/\bsvc\b/g, "service"],
];

function normalize(s: string): string {
  let t = s.toLowerCase().replace(/^(sq|tst|sp|pp|paypal|dd|ggl|apl|py|toast)\s*\*\s*/, "");
  t = t.replace(/[^a-z ]+/g, " ");
  for (const [re, rep] of ABBREV) t = t.replace(re, rep);
  return t.replace(/\s+/g, " ").trim();
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Character-trigram hashing embedding, L2-normalized. Robust to truncation and missing vowels. */
export function embedMerchant(name: string): number[] {
  const v = new Array<number>(EMBED_DIMS).fill(0);
  for (const word of normalize(name).split(" ")) {
    if (!word) continue;
    const w = ` ${word} `;
    for (let i = 0; i + 3 <= w.length; i++) v[hash(w.slice(i, i + 3)) % EMBED_DIMS] += 1;
    v[hash(`w:${word}`) % EMBED_DIMS] += 0.5;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export function cosine(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export type MerchantDoc = { name: string; category: string; embedding?: number[] };
export type VectorMatch = { name: string; category: string; similarity: number; source: "atlas" | "memory" };

/** Atlas $vectorSearch, falling back to in-memory cosine over `known`. */
export async function findSimilarMerchant(
  raw: string,
  known: MerchantDoc[],
  minSimilarity = 0.62,
  opts: { useDb?: boolean } = {}
): Promise<VectorMatch | null> {
  const q = embedMerchant(raw);
  const db = opts.useDb === false ? null : await getDb();
  if (db) {
    try {
      const rows = await db
        .collection<MerchantDoc>(MERCHANT_COLLECTION)
        .aggregate<Document>([
          { $vectorSearch: { index: MERCHANT_VECTOR_INDEX, path: "embedding", queryVector: q, numCandidates: 50, limit: 3 } },
          { $project: { _id: 0, name: 1, category: 1, score: { $meta: "vectorSearchScore" } } },
        ])
        .toArray();
      const top = rows[0];
      // Atlas cosine score is (1 + cos) / 2
      if (top && typeof top.name === "string" && typeof top.category === "string" && typeof top.score === "number") {
        const sim = top.score * 2 - 1;
        if (sim >= minSimilarity) return { name: top.name, category: top.category, similarity: sim, source: "atlas" };
        return null;
      }
    } catch (err) {
      console.warn("[mongodb] vector search failed, using in-memory:", (err as Error).message);
    }
  }
  let best: VectorMatch | null = null;
  for (const k of known) {
    const sim = cosine(q, k.embedding ?? embedMerchant(k.name));
    if (sim >= minSimilarity && (!best || sim > best.similarity)) best = { name: k.name, category: k.category, similarity: sim, source: "memory" };
  }
  return best;
}

/** Upserts merchants with embeddings and creates the Atlas vector index if missing. Safe to re-run. */
export async function syncMerchantVectors(merchants: MerchantDoc[]): Promise<{ upserted: number; index: "created" | "exists" | "skipped" }> {
  const db = await getDb();
  if (!db) return { upserted: 0, index: "skipped" };
  const col = db.collection<MerchantDoc>(MERCHANT_COLLECTION);
  const ops = merchants.map((m) => ({
    updateOne: { filter: { name: m.name }, update: { $set: { name: m.name, category: m.category, embedding: embedMerchant(m.name) } }, upsert: true },
  }));
  if (ops.length) await col.bulkWrite(ops, { ordered: false });
  try {
    const existing = await col.listSearchIndexes(MERCHANT_VECTOR_INDEX).toArray();
    if (existing.length) return { upserted: ops.length, index: "exists" };
    await col.createSearchIndex({
      name: MERCHANT_VECTOR_INDEX,
      type: "vectorSearch",
      definition: { fields: [{ type: "vector", path: "embedding", numDimensions: EMBED_DIMS, similarity: "cosine" }] },
    });
    return { upserted: ops.length, index: "created" };
  } catch (err) {
    console.warn("[mongodb] could not create vector index:", (err as Error).message);
    return { upserted: ops.length, index: "skipped" };
  }
}
