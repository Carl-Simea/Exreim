// Lazy Mongo access for scoring. Shares the client agent A's lib/db.ts creates
// (same globalThis slot) so we don't open a second connection pool.
// Returns null when MONGODB_URI isn't set, so everything here degrades to in-memory.

type AnyDb = {
  collection: (name: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const g = globalThis as unknown as { _mongoClient?: Promise<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function getScoringDb(): Promise<AnyDb | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  try {
    if (!g._mongoClient) {
      const { MongoClient } = await import("mongodb");
      g._mongoClient = new MongoClient(uri).connect();
    }
    const client = await g._mongoClient;
    const fromUri = client.options?.dbName;
    return client.db(fromUri && fromUri !== "test" ? fromUri : "reimburse");
  } catch (err) {
    console.warn("[scoring] mongo unavailable:", (err as Error).message);
    return null;
  }
}
