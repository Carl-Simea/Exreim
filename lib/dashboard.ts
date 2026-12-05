import { collections } from "./db";
import type { Decision, Tier, Transaction } from "./types";

export type DashboardRow = Transaction & {
  employeeName: string;
  tier: Tier | null;
  reason: string | null;
  signals: string[];
  paidAt: string | null;
};

export type DashboardData = {
  rows: DashboardRow[];
  paidToday: number;
  paidTodayCount: number;
  counts: Record<Tier | "pending", number>;
};

const TIERS: Tier[] = ["work", "unsure", "personal"];

function startOfTodayNY(): Date {
  const now = new Date();
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
  // Midnight NY is 04:00 or 05:00 UTC; take the later bound of the two that is <= now.
  for (const off of ["-05:00", "-04:00"]) {
    const d = new Date(`${ymd}T00:00:00${off}`);
    const back = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
    const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(d);
    if (back === ymd && h === "0") return d;
  }
  return new Date(`${ymd}T00:00:00-05:00`);
}

export async function getDashboardData(limit = 40): Promise<DashboardData> {
  const c = await collections();

  const [txns, employees] = await Promise.all([
    c.transactions.find({}, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(limit).toArray(),
    c.employees.find({}, { projection: { _id: 0, id: 1, name: 1 } }).toArray(),
  ]);
  const ids = txns.map((t) => t.id);
  const decisions = await c.decisions
    .find({ transactionId: { $in: ids } }, { projection: { _id: 0 } })
    .toArray();

  const nameById = new Map(employees.map((e) => [e.id, e.name]));
  const decById = new Map<string, Decision>(decisions.map((d) => [d.transactionId, d]));

  const rows: DashboardRow[] = txns.map((t) => {
    const d = decById.get(t.id);
    const statusTier = (TIERS as string[]).includes(t.status) ? (t.status as Tier) : null;
    return {
      ...t,
      employeeName: nameById.get(t.employeeId) ?? t.employeeId,
      tier: d?.tier ?? statusTier,
      reason: d?.reason ?? null,
      signals: d?.signals ?? [],
      paidAt: d?.paidAt ?? null,
    };
  });

  const since = startOfTodayNY().toISOString();
  const paid = await c.decisions
    .aggregate<{ total: number; n: number }>([
      { $match: { paidAt: { $gte: since } } },
      {
        $lookup: { from: "transactions", localField: "transactionId", foreignField: "id", as: "t" },
      },
      {
        $group: {
          _id: null,
          total: { $sum: { $ifNull: ["$amountPaid", { $first: "$t.amount" }] } },
          n: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const tierCounts = await c.decisions
    .aggregate<{ _id: Tier; n: number }>([{ $group: { _id: "$tier", n: { $sum: 1 } } }])
    .toArray();
  const totalTxns = await c.transactions.countDocuments();
  const counts = { work: 0, unsure: 0, personal: 0, pending: 0 };
  for (const t of tierCounts) if (t._id in counts) counts[t._id] = t.n;
  counts.pending = Math.max(0, totalTxns - counts.work - counts.unsure - counts.personal);

  return {
    rows,
    paidToday: Math.round((paid[0]?.total ?? 0) * 100) / 100,
    paidTodayCount: paid[0]?.n ?? 0,
    counts,
  };
}
