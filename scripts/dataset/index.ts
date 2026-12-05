// npm run dataset -- [--db reimburse_dataset] [--days 90] [--seed 20261205] [--dry] [--json out.json]
//
// Writes the eval/analytics dataset to MongoDB (Atlas or local replica set). Uses its own database
// (default `reimburse_dataset`) so it never clobbers the demo db that `npm run seed` owns.
// Agent B's eval reads it with:  MONGODB_URI=<same cluster>/reimburse_dataset npx tsx scripts/eval/mongo.ts
import { writeFileSync } from "node:fs";
import { config } from "dotenv";
import { MongoClient, type Db, type IndexSpecification } from "mongodb";
import { EMBED_DIMS, MERCHANT_VECTOR_INDEX, embedMerchant } from "../../lib/sponsors/mongodb";
import { generateDataset, summarize, type Dataset } from "./generate";

config({ path: ".env.local" });
config();

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const DRY = process.argv.includes("--dry");
const DB_NAME = arg("--db") ?? process.env.DATASET_DB ?? "reimburse_dataset";

const COLLECTIONS = ["companies", "employees", "transactions", "receipts", "calendar", "feedback", "merchants"] as const;

/** Indexes for the dashboard + eval access patterns. */
const INDEXES: Record<(typeof COLLECTIONS)[number], IndexSpecification[]> = {
  companies: [{ id: 1 }],
  employees: [{ id: 1 }, { companyId: 1, "office.city": 1 }],
  transactions: [
    { id: 1 },
    { timestamp: 1 }, // eval replays in time order; feed is newest first
    { employeeId: 1, timestamp: -1 }, // employee view, scoring context
    { status: 1, timestamp: -1 }, // approvals / feed filters
    { label: 1, category: 1 }, // eval slices
    { merchantName: 1 },
  ],
  receipts: [{ transactionId: 1 }, { employeeId: 1, timestamp: -1 }],
  calendar: [{ employeeId: 1, start: 1 }, { kind: 1, start: 1 }],
  feedback: [{ transactionId: 1 }, { employeeId: 1, createdAt: -1 }],
  merchants: [{ name: 1 }],
};

async function write(db: Db, ds: Dataset) {
  for (const name of COLLECTIONS) await db.collection(name).deleteMany({});
  const merchants = ds.merchants.map((m) => ({ ...m, embedding: embedMerchant(m.name) }));
  const batches: [string, object[]][] = [
    ["companies", [ds.company]],
    ["employees", ds.employees],
    ["transactions", ds.transactions],
    ["receipts", ds.receipts],
    ["calendar", ds.calendar],
    ["feedback", ds.feedback],
    ["merchants", merchants],
  ];
  for (const [name, docs] of batches) {
    for (let i = 0; i < docs.length; i += 1000) await db.collection(name).insertMany(docs.slice(i, i + 1000).map((d) => ({ ...d })));
  }
  for (const name of COLLECTIONS) {
    for (const spec of INDEXES[name]) await db.collection(name).createIndex(spec);
  }

  // Atlas Vector Search on merchant names (same definition agent B queries). Local mongod can't.
  let vector = "skipped (not Atlas)";
  try {
    const col = db.collection("merchants");
    const existing = await col.listSearchIndexes(MERCHANT_VECTOR_INDEX).toArray();
    if (existing.length) vector = "exists";
    else {
      await col.createSearchIndex({
        name: MERCHANT_VECTOR_INDEX,
        type: "vectorSearch",
        definition: { fields: [{ type: "vector", path: "embedding", numDimensions: EMBED_DIMS, similarity: "cosine" }] },
      });
      vector = "created";
    }
  } catch (e) {
    vector = `skipped (${(e as Error).message.split("\n")[0].slice(0, 80)})`;
  }
  return vector;
}

async function main() {
  const t0 = performance.now();
  const ds = generateDataset({
    seed: arg("--seed") ? Number(arg("--seed")) : undefined,
    days: arg("--days") ? Number(arg("--days")) : undefined,
  });
  const summary = summarize(ds);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`generated in ${Math.round(performance.now() - t0)}ms`);
  const out = arg("--json");
  if (out) writeFileSync(out, JSON.stringify(ds));
  if (DRY) return;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set. Use --dry to just generate.");
    process.exit(1);
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    const vector = await write(db, ds);
    console.log(`wrote to db "${DB_NAME}" in ${Math.round(performance.now() - t0)}ms. vector index ${MERCHANT_VECTOR_INDEX}: ${vector}`);
  } finally {
    await client.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
