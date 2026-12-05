import AutoRefresh from "./components/AutoRefresh";
import { getDashboardData, type DashboardData, type DashboardRow } from "@/lib/dashboard";
import type { Tier } from "@/lib/types";

export const dynamic = "force-dynamic";

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const TIER_STYLE: Record<Tier, string> = {
  work: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
  unsure: "bg-amber-500/15 text-amber-300 ring-amber-500/40",
  personal: "bg-rose-500/15 text-rose-300 ring-rose-500/40",
};

const STATUS_STYLE: Record<string, string> = {
  paid: "text-emerald-400",
  rejected: "text-rose-400",
  needs_approval: "text-sky-400",
  new: "text-slate-500",
};

function TierTag({ tier }: { tier: Tier | null }) {
  if (!tier) {
    return (
      <span className="rounded-full px-2.5 py-0.5 text-xs font-medium text-slate-400 ring-1 ring-slate-600">
        scoring…
      </span>
    );
  }
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ring-1 ${TIER_STYLE[tier]}`}>
      {tier}
    </span>
  );
}

function Row({ r }: { r: DashboardRow }) {
  const when = new Date(r.timestamp).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
  const status = r.paidAt ? "paid" : r.status;
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 border-b border-slate-800 px-5 py-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <TierTag tier={r.tier} />
          <span className="truncate font-medium text-slate-100">{r.merchant}</span>
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {r.employeeName} · {r.category.replace("_", " ")} · {when}
        </div>
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <p className="text-sm text-slate-300">{r.reason ?? <span className="text-slate-600">waiting on the agent</span>}</p>
        {r.signals.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {r.signals.map((s) => (
              <span key={s} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
                {s}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="row-start-1 text-right sm:row-start-auto">
        <div className="font-mono text-lg tabular-nums text-slate-100">{usd(r.amount)}</div>
        <div className={`text-xs ${STATUS_STYLE[status] ?? "text-slate-400"}`}>{status.replace("_", " ")}</div>
      </div>
    </li>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
      <div className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
    </div>
  );
}

function Setup({ message }: { message: string }) {
  return (
    <main className="mx-auto max-w-xl p-10 text-slate-300">
      <h1 className="text-xl font-semibold text-slate-100">Can&apos;t reach the database</h1>
      <p className="mt-2 text-sm text-slate-400">{message}</p>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm">
        <li>cp .env.example .env.local and set MONGODB_URI</li>
        <li>npm run seed</li>
        <li>npm run dev</li>
      </ol>
      <div className="mt-6"><AutoRefresh /></div>
    </main>
  );
}

export default async function Dashboard() {
  let data: DashboardData;
  try {
    data = await getDashboardData();
  } catch (e) {
    return <Setup message={e instanceof Error ? e.message : String(e)} />;
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">Instant Reimbursement Agent</h1>
          <p className="text-sm text-slate-500">Spots your work charges. Pays you back. No receipts.</p>
        </div>
        <AutoRefresh />
      </header>

      <section className="mt-8 rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 to-slate-900 p-8">
        <div className="text-sm font-medium uppercase tracking-widest text-emerald-300/80">Paid back today</div>
        <div className="mt-2 font-mono text-6xl font-bold tabular-nums text-emerald-300 sm:text-7xl">
          {usd(data.paidToday)}
        </div>
        <div className="mt-2 text-sm text-slate-400">
          {data.paidTodayCount} {data.paidTodayCount === 1 ? "charge" : "charges"} reimbursed instantly
        </div>
      </section>

      <section className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="work" value={data.counts.work} tone="text-emerald-300" />
        <Stat label="unsure" value={data.counts.unsure} tone="text-amber-300" />
        <Stat label="personal" value={data.counts.personal} tone="text-rose-300" />
        <Stat label="scoring" value={data.counts.pending} tone="text-slate-300" />
      </section>

      <section className="mt-8 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/40">
        <h2 className="border-b border-slate-800 px-5 py-3 text-sm font-medium text-slate-400">Latest charges</h2>
        {data.rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No charges yet. Run npm run seed.</p>
        ) : (
          <ul>{data.rows.map((r) => <Row key={r.id} r={r} />)}</ul>
        )}
      </section>
    </main>
  );
}
