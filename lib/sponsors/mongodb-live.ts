// MongoDB Atlas, agent A's half: live updates + time-series.
//
// 1. Change streams: one db-level stream over the collections the dashboard shows. /api/stream
//    forwards each change as a server-sent event, so the dashboard updates the moment a charge
//    lands instead of polling. Atlas is always a replica set; a standalone mongod can't open a
//    change stream, so we fall back to a cheap 2s poll and say so in the UI badge.
// 2. Time-series: `charge_events` (timeField "at", metaField "meta"), one point per scored charge and
//    per payout. Append-only, so it's a natural fit for time-series; the operational `transactions`
//    collection stays a regular collection because statuses change and change streams can't watch
//    time-series collections.
import type { ChangeStreamDocument, Db, Document } from "mongodb";
import { getDb } from "@/lib/db";

export const MONGODB_LIVE_BADGE = { sponsor: "MongoDB", label: "Live via Atlas change streams" } as const;

export const WATCHED = ["transactions", "decisions", "payouts", "messages", "rebills", "timings"] as const;
export const EVENTS_COLLECTION = "charge_events";

export type LiveEvent = {
  /** which collection changed */
  coll: string;
  op: "insert" | "update" | "replace" | "delete" | "poll";
  /** business id when we have one (transaction id, payout id) */
  id?: string;
  at: string;
};

export type LiveMode = "change-stream" | "polling";

function toEvent(ch: ChangeStreamDocument<Document>): LiveEvent | null {
  if (!("ns" in ch) || !ch.ns || !("coll" in ch.ns)) return null;
  const op = ch.operationType;
  if (op !== "insert" && op !== "update" && op !== "replace" && op !== "delete") return null;
  const doc = "fullDocument" in ch ? ch.fullDocument : undefined;
  const raw = doc?.id ?? doc?.transactionId;
  return { coll: ch.ns.coll ?? "?", op, id: typeof raw === "string" ? raw : undefined, at: new Date().toISOString() };
}

/**
 * Calls `onEvent` for every change until `signal` aborts. Resolves with the mode it ran in.
 * Never throws: if the stream can't open (standalone mongod, permissions), it polls instead.
 */
export async function watchActivity(
  onEvent: (e: LiveEvent) => void,
  signal: AbortSignal,
  onMode?: (m: LiveMode) => void,
): Promise<LiveMode> {
  let db: Db;
  try {
    db = await getDb();
  } catch {
    onMode?.("polling");
    await pollLoop(null, onEvent, signal);
    return "polling";
  }

  try {
    const stream = db.watch(
      [{ $match: { "ns.coll": { $in: [...WATCHED] }, operationType: { $in: ["insert", "update", "replace", "delete"] } } }],
      { fullDocument: "default", maxAwaitTimeMS: 1000 },
    );
    signal.addEventListener("abort", () => void stream.close().catch(() => null), { once: true });
    // tryNext() returns within maxAwaitTimeMS, and throws right away on a standalone mongod
    const first = await stream.tryNext();
    onMode?.("change-stream");
    if (first) {
      const e = toEvent(first);
      if (e) onEvent(e);
    }
    for await (const ch of stream) {
      if (signal.aborted) break;
      const e = toEvent(ch);
      if (e) onEvent(e);
    }
    return "change-stream";
  } catch (err) {
    if (signal.aborted) return "change-stream";
    console.warn("[mongodb-live] change stream unavailable, polling:", (err as Error).message);
    onMode?.("polling");
    await pollLoop(db, onEvent, signal);
    return "polling";
  }
}

/** Fallback: emit a "poll" event when the newest decision/payout/message changes. */
async function pollLoop(db: Db | null, onEvent: (e: LiveEvent) => void, signal: AbortSignal) {
  let last = "";
  while (!signal.aborted) {
    try {
      db ??= await getDb();
      const [d, p, m] = await Promise.all(
        ["decisions", "payouts", "messages"].map((n) =>
          db!.collection(n).find({}, { projection: { _id: 1 } }).sort({ _id: -1 }).limit(1).next(),
        ),
      );
      const [tx] = await db.collection("transactions").find({}, { projection: { status: 1 } }).sort({ _id: -1 }).limit(1).toArray();
      const stamp = [d?._id, p?._id, m?._id, tx?._id, tx?.status].map(String).join("|");
      const paidCount = await db.collection("decisions").countDocuments({ paidAt: { $exists: true } });
      const key = `${stamp}|${paidCount}`;
      if (last && key !== last) onEvent({ coll: "*", op: "poll", at: new Date().toISOString() });
      last = key;
    } catch {
      // keep trying
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// ---------------- time-series ----------------

export type ChargeEventMeta = {
  kind: "scored" | "paid";
  employeeId: string;
  tier?: "work" | "unsure" | "personal";
  category?: string;
};

let ensured: Promise<void> | null = null;

/** Creates the time-series collection once (no-op if it exists). */
export function ensureTimeSeries(db: Db): Promise<void> {
  ensured ??= db
    .createCollection(EVENTS_COLLECTION, {
      timeseries: { timeField: "at", metaField: "meta", granularity: "seconds" },
      expireAfterSeconds: 60 * 60 * 24 * 120,
    })
    .then(() => undefined)
    .catch((e: { codeName?: string }) => {
      if (e?.codeName !== "NamespaceExists") {
        ensured = null;
        throw e;
      }
    });
  return ensured;
}

/** Demo reset: drop and recreate the time-series collection, then backfill it. */
export async function resetTimeSeries(db: Db, points: { at: Date; meta: ChargeEventMeta; amount: number }[]) {
  await db.collection(EVENTS_COLLECTION).drop().catch(() => null);
  ensured = null;
  await ensureTimeSeries(db);
  if (points.length) await db.collection(EVENTS_COLLECTION).insertMany(points.map((p) => ({ ...p })));
}

/** Best effort: analytics must never break a charge or a payout. */
export async function recordChargeEvent(meta: ChargeEventMeta, amount: number, at: string | Date = new Date()) {
  if (!process.env.MONGODB_URI) return; // unit tests / no db
  try {
    const db = await getDb();
    await ensureTimeSeries(db);
    await db.collection(EVENTS_COLLECTION).insertOne({ at: new Date(at), meta, amount });
  } catch (e) {
    console.warn("[mongodb-live] time-series write skipped:", (e as Error).message);
  }
}

export type ActivityBucket = { at: string; work: number; unsure: number; personal: number; paid: number; paidAmount: number };

/**
 * Charges scored (by tier) + money paid back per hour/day since `since`, straight off the
 * time-series collection with $dateTrunc. Buckets with no activity are filled with zeros.
 */
export async function activity(since: Date, unit: "hour" | "day" = "day", tz = "America/New_York"): Promise<ActivityBucket[]> {
  const db = await getDb();
  await ensureTimeSeries(db);
  const count = (tier: string) => ({ $sum: { $cond: [{ $and: [{ $eq: ["$meta.kind", "scored"] }, { $eq: ["$meta.tier", tier] }] }, 1, 0] } });
  const rows = await db
    .collection(EVENTS_COLLECTION)
    .aggregate<{ _id: Date; work: number; unsure: number; personal: number; paid: number; paidAmount: number }>([
      { $match: { at: { $gte: since } } },
      {
        $group: {
          _id: { $dateTrunc: { date: "$at", unit, timezone: tz } },
          work: count("work"),
          unsure: count("unsure"),
          personal: count("personal"),
          paid: { $sum: { $cond: [{ $eq: ["$meta.kind", "paid"] }, 1, 0] } },
          paidAmount: { $sum: { $cond: [{ $eq: ["$meta.kind", "paid"] }, "$amount", 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  const byKey = new Map(rows.map((r) => [r._id.getTime(), r]));
  const step = unit === "hour" ? 3_600_000 : 86_400_000;
  const first = rows[0]?._id.getTime();
  const out: ActivityBucket[] = [];
  if (first == null) return out;
  // walk from the first bucket to now; DST shifts are absorbed by snapping to the nearest real bucket
  for (let t = first; t <= Date.now(); t += step) {
    const near = [...byKey.keys()].find((k) => Math.abs(k - t) < step / 2);
    const r = near != null ? byKey.get(near) : undefined;
    out.push({
      at: new Date(near ?? t).toISOString(),
      work: r?.work ?? 0,
      unsure: r?.unsure ?? 0,
      personal: r?.personal ?? 0,
      paid: r?.paid ?? 0,
      paidAmount: Math.round((r?.paidAmount ?? 0) * 100) / 100,
    });
  }
  return out;
}
