import { MongoClient, type Db } from "mongodb";
import type { ScoreResult } from "./types";

// Cache the client across hot reloads / warm serverless invocations.
const g = globalThis as unknown as { _mongo?: Promise<MongoClient> };

export async function getClient(): Promise<MongoClient | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  g._mongo ??= new MongoClient(uri).connect();
  return g._mongo;
}

export async function getDb(): Promise<Db | null> {
  const client = await getClient();
  return client ? client.db(process.env.MONGODB_DB || "expense_agent") : null;
}

/** Upsert by chargeId into the "scores" collection. Returns false if Mongo isn't configured. */
export async function saveScore(result: ScoreResult): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  await db.collection<ScoreResult>("scores").updateOne(
    { chargeId: result.chargeId },
    { $set: result },
    { upsert: true },
  );
  return true;
}

export async function closeDb() {
  if (g._mongo) {
    await (await g._mongo).close();
    g._mongo = undefined;
  }
}
