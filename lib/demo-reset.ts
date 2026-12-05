// Demo reset: wipe every collection except the policy and price caches, then reseed.
import { getDb } from "./db";
import { seedDatabase } from "./seed";

const KEEP = new Set(["policy", "marketPriceCache", "perDiemCache"]);

export async function resetDemoData() {
  const db = await getDb();
  const cols = (await db.listCollections({}, { nameOnly: true }).toArray()) as { name: string }[];
  await Promise.all(cols.filter((c) => !KEEP.has(c.name) && !c.name.startsWith("system.")).map((c) => db.collection(c.name).deleteMany({})));
  return seedDatabase(db);
}
