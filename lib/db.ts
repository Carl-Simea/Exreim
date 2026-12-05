import { MongoClient, type Db, type Document } from "mongodb";
import type {
  CalendarEvent,
  Company,
  Decision,
  EmailReceipt,
  Employee,
  Feedback,
  Transaction,
} from "./types";
import type { LedgerRow } from "./payout/ledger";
import { MemDb } from "./memdb";

const DEFAULT_DB = "reimburse";

// Reuse one client across hot reloads in dev and across invocations in prod.
const globalForMongo = globalThis as unknown as { _mongoClient?: Promise<MongoClient> };

/** No MONGODB_URI: run on the in-memory db (lib/memdb.ts), seeded on first use. Zero keys needed. */
export const usingMemoryDb = () => !process.env.MONGODB_URI;

const globalForMem = globalThis as unknown as { _memDb?: Promise<Db> };

function memoryDb(): Promise<Db> {
  globalForMem._memDb ??= (async () => {
    const db = new MemDb() as unknown as Db;
    const { seedDatabase } = await import("./seed");
    await seedDatabase(db);
    console.log("[db] MONGODB_URI not set: using seeded in-memory db");
    return db;
  })().catch((err) => {
    globalForMem._memDb = undefined;
    throw err;
  });
  return globalForMem._memDb;
}

export function getClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    const fake = { db: () => memoryDb(), close: async () => {}, options: { dbName: "reimburse-memory" } };
    return Promise.resolve(fake as unknown as MongoClient);
  }
  if (!globalForMongo._mongoClient) {
    // Small pool + fast fail: serverless functions each hold a client, and a bad URI
    // should show the setup screen in seconds instead of hanging the request.
    globalForMongo._mongoClient = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      appName: "instant-reimbursement",
    })
      .connect()
      .catch((err) => {
        globalForMongo._mongoClient = undefined; // let the next request retry
        throw err;
      });
  }
  return globalForMongo._mongoClient;
}

export async function getDb(): Promise<Db> {
  if (usingMemoryDb()) return memoryDb();
  const client = await getClient();
  // Uses the db name in the URI path if present, else "reimburse".
  const fromUri = client.options.dbName;
  return client.db(fromUri && fromUri !== "test" ? fromUri : DEFAULT_DB);
}

// Policy is owned by lib/policy (see lib/policy/store.ts): one doc, _id "active".
export type PolicyDoc = Document;

export type SmsLog = { to: string; body: string; sid: string; mocked: boolean; channel?: "sms" | "whatsapp"; createdAt: string };

export async function collections() {
  const db = await getDb();
  return {
    employees: db.collection<Employee>("employees"),
    transactions: db.collection<Transaction>("transactions"),
    policy: db.collection<PolicyDoc>("policy"),
    decisions: db.collection<Decision>("decisions"),
    feedback: db.collection<Feedback>("feedback"),
    // extras used by seed + scoring
    companies: db.collection<Company>("companies"),
    calendar: db.collection<CalendarEvent>("calendar"),
    receipts: db.collection<EmailReceipt>("receipts"),
    messages: db.collection<SmsLog>("messages"),
    payouts: db.collection<LedgerRow>("payouts"),
  };
}

export type Collections = Awaited<ReturnType<typeof collections>>;
