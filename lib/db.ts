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

const DEFAULT_DB = "reimburse";

// Reuse one client across hot reloads in dev and across invocations in prod.
const globalForMongo = globalThis as unknown as { _mongoClient?: Promise<MongoClient> };

export function getClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set (see .env.example)");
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
  const client = await getClient();
  // Uses the db name in the URI path if present, else "reimburse".
  const fromUri = client.options.dbName;
  return client.db(fromUri && fromUri !== "test" ? fromUri : DEFAULT_DB);
}

// Policy is owned by lib/policy (see lib/policy/store.ts): one doc, _id "active".
export type PolicyDoc = Document;

export type SmsLog = { to: string; body: string; sid: string; mocked: boolean; createdAt: string };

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
