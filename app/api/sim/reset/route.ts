import { NextResponse } from "next/server";
import { isSimSms } from "@/lib/notify/sim";
import { deps } from "@/lib/payout/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST: undo every charge made by the /phone demo button, and clear the simulated threads.
// Only rows tied to those transaction ids are removed (transactions, decisions, payouts, feedback,
// timings, line items, Monk exports, ...), so seed data is never touched. Without this, repeated
// demo runs pile up against the $75/day meal cap and later runs pay less.
export async function POST() {
  if (!isSimSms()) return NextResponse.json({ error: "sim mode is off (set SMS_MODE=sim)" }, { status: 404 });
  const db = await deps.db();
  const ids = (await db.collection<{ transactionId: string }>("sim_demo_charges").distinct("transactionId")) as string[];

  const removed: Record<string, number> = {};
  if (ids.length) {
    removed.transactions = (await db.collection("transactions").deleteMany({ id: { $in: ids } })).deletedCount;
    for (const { name, type } of await db.listCollections({}, { nameOnly: true }).toArray()) {
      // time-series collections (activity chart points) can't be filtered by id; leave them
      if (type !== "collection" || name === "transactions" || name === "sim_demo_charges") continue;
      const n = (await db.collection(name).deleteMany({ transactionId: { $in: ids } })).deletedCount;
      if (n) removed[name] = n;
    }
  }
  await db.collection("sim_demo_charges").deleteMany({});
  removed.sim_messages = (await db.collection("sim_messages").deleteMany({})).deletedCount;
  return NextResponse.json({ ok: true, demoCharges: ids.length, removed });
}
