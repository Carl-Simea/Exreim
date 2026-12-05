// Read model for the dashboard. One round trip per section, all on indexed fields.
import { collections, type SmsLog } from "./db";
import { startOfTodayNY } from "./time";
import { moneyFlow, type MoneyFlow } from "./payout/rebill";
import { latencyReport, type LatencyReport } from "./payout/timing";
import { activity, type ActivityBucket } from "./sponsors/mongodb-live";
import { oasisMode } from "./sponsors/oasis";
import type { Decision, Employee, Tier, Transaction, TransactionStatus } from "./types";

export type FeedItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  merchant: string;
  category: string;
  amount: number;
  timestamp: string;
  status: TransactionStatus;
  tier: Tier | null;
  score: number | null;
  reason: string | null;
  signals: string[];
  decidedAt: string | null;
  paidAt: string | null;
  amountPaid: number | null;
  /** Oasis-sealed personal charge: merchant/location/reason are not in the company db */
  private: boolean;
};

export type ApprovalItem = FeedItem & { holdReason: string | null; payoutAmount: number | null };

export type Stats = {
  paidToday: number;
  paidTodayCount: number;
  avgSecondsToReimburse: number | null;
  autoHandledPct: number | null;
  chargesToday: number;
  questionsAsked: number;
};

export type EmployeeSummary = Pick<Employee, "id" | "name" | "phone"> & { office: string };

export type EmployeeDetail = {
  employee: EmployeeSummary;
  paidTotal: number;
  paidToday: number;
  pending: FeedItem[];
  charges: FeedItem[];
  texts: SmsLog[];
};

export type DashboardData = {
  stats: Stats;
  feed: FeedItem[];
  approvals: ApprovalItem[];
  employees: EmployeeSummary[];
  employee: EmployeeDetail | null;
  moneyFlow: MoneyFlow | null;
  latency: LatencyReport | null;
  /** daily buckets off the charge_events time-series collection */
  activity: ActivityBucket[];
  /** "rofl" when personal charges go to a real Oasis enclave, else "mock" */
  oasis: "rofl" | "mock";
  generatedAt: string;
};

type Tx = Transaction & { _id?: unknown };

function join(txs: Tx[], decs: Decision[], names: Map<string, string>): FeedItem[] {
  const byTx = new Map(decs.map((d) => [d.transactionId, d]));
  return txs.map((t) => {
    const d = byTx.get(t.id);
    return {
      id: t.id,
      employeeId: t.employeeId,
      employeeName: names.get(t.employeeId) ?? t.employeeId,
      merchant: t.merchant,
      category: t.category,
      amount: t.amount,
      timestamp: t.timestamp,
      status: t.status,
      tier: d?.tier ?? null,
      score: d?.score ?? null,
      reason: d?.reason ?? null,
      signals: d?.signals ?? [],
      decidedAt: d?.createdAt ?? null,
      paidAt: d?.paidAt ?? null,
      amountPaid: d?.amountPaid ?? null,
      private: d?.private ?? false,
    };
  });
}

export async function getDashboardData(opts: { employeeId?: string; feedLimit?: number } = {}): Promise<DashboardData> {
  const c = await collections();
  const since = startOfTodayNY().toISOString();
  const noId = { projection: { _id: 0 } } as const;

  const [employees, feedTx, heldTx, todays] = await Promise.all([
    c.employees.find({}, noId).sort({ name: 1 }).toArray(),
    // newest inserted first: that's the order charges "land" in
    c.transactions.find({}, noId).sort({ _id: -1 }).limit(opts.feedLimit ?? 30).toArray(),
    c.transactions.find({ status: "needs_approval" }, noId).sort({ _id: -1 }).limit(50).toArray(),
    c.decisions.find({ createdAt: { $gte: since } }, noId).toArray(),
  ]);
  const names = new Map(employees.map((e) => [e.id, e.name]));
  const summaries: EmployeeSummary[] = employees.map((e) => ({
    id: e.id,
    name: e.name,
    phone: e.phone,
    office: e.office.city,
  }));

  const ids = [...feedTx, ...heldTx].map((t) => t.id);
  const [decs, holds, paidToday] = await Promise.all([
    c.decisions.find({ transactionId: { $in: ids } }, noId).toArray(),
    c.payouts.find({ transactionId: { $in: heldTx.map((t) => t.id) }, status: "needs_approval" }, noId).toArray(),
    c.decisions.find({ paidAt: { $gte: since } }, noId).toArray(),
  ]);

  // ----- stats (today, New York) -----
  const paidSum = paidToday.reduce((s, d) => s + (d.amountPaid ?? 0), 0);
  const waits = paidToday
    .map((d) => (new Date(d.paidAt!).getTime() - new Date(d.createdAt).getTime()) / 1000)
    .filter((x) => Number.isFinite(x) && x >= 0);
  const todaysTxIds = todays.map((d) => d.transactionId);
  const heldToday = todaysTxIds.length
    ? await c.payouts.countDocuments({ transactionId: { $in: todaysTxIds }, decidedBy: { $exists: true } }) +
      (await c.transactions.countDocuments({ id: { $in: todaysTxIds }, status: "needs_approval" }))
    : 0;
  const asked = todays.filter((d) => d.tier === "unsure").length;
  const auto = todays.length - asked - heldToday;

  const stats: Stats = {
    paidToday: Math.round(paidSum * 100) / 100,
    paidTodayCount: paidToday.length,
    avgSecondsToReimburse: waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : null,
    autoHandledPct: todays.length ? Math.max(0, Math.round((auto / todays.length) * 100)) : null,
    chargesToday: todays.length,
    questionsAsked: asked,
  };

  const holdByTx = new Map(holds.map((p) => [p.transactionId, p]));
  const approvals: ApprovalItem[] = join(heldTx, decs, names).map((f) => ({
    ...f,
    holdReason: holdByTx.get(f.id)?.reason ?? null,
    payoutAmount: holdByTx.get(f.id)?.amount ?? null,
  }));

  return {
    stats,
    feed: join(feedTx, decs, names),
    approvals,
    employees: summaries,
    employee: opts.employeeId ? await getEmployeeDetail(opts.employeeId, summaries, since) : null,
    // agent C's money out vs rebilled-to-clients summary (Monk); never let it break the page
    moneyFlow: await moneyFlow({ sinceDays: 30, limit: 6 }).catch(() => null),
    latency: await latencyReport(8).catch(() => null),
    oasis: oasisMode(),
    activity: await activity(new Date(Date.now() - 21 * 86_400_000), "day").catch(() => []),
    generatedAt: new Date().toISOString(),
  };
}

async function getEmployeeDetail(
  employeeId: string,
  employees: EmployeeSummary[],
  since: string,
): Promise<EmployeeDetail | null> {
  const employee = employees.find((e) => e.id === employeeId);
  if (!employee) return null;
  const c = await collections();
  const noId = { projection: { _id: 0 } } as const;
  const names = new Map(employees.map((e) => [e.id, e.name]));

  const [charges, pending, texts, paid] = await Promise.all([
    c.transactions.find({ employeeId }, noId).sort({ timestamp: -1 }).limit(25).toArray(),
    c.transactions.find({ employeeId, status: "unsure" }, noId).sort({ timestamp: -1 }).toArray(),
    c.messages.find({ to: employee.phone }, noId).sort({ createdAt: -1 }).limit(12).toArray(),
    c.decisions
      .aggregate<{ total: number; today: number }>([
        { $match: { employeeId, paidAt: { $exists: true } } },
        {
          $group: {
            _id: null,
            total: { $sum: "$amountPaid" },
            today: { $sum: { $cond: [{ $gte: ["$paidAt", since] }, "$amountPaid", 0] } },
          },
        },
      ])
      .toArray(),
  ]);
  const decs = await c.decisions
    .find({ transactionId: { $in: [...charges, ...pending].map((t) => t.id) } }, noId)
    .toArray();

  return {
    employee,
    paidTotal: Math.round((paid[0]?.total ?? 0) * 100) / 100,
    paidToday: Math.round((paid[0]?.today ?? 0) * 100) / 100,
    pending: join(pending, decs, names),
    charges: join(charges, decs, names),
    texts: texts.reverse(),
  };
}
