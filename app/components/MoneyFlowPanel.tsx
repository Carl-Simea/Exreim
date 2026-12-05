"use client";

// Money out (reimbursed to employees) next to money back in (rebilled to clients via Monk).
// Drop-in for the dashboard: <MoneyFlowPanel initial={await moneyFlow()} />
import { animate, AnimatePresence, motion, useMotionValue, useTransform } from "framer-motion";
import { useEffect, useState } from "react";
import type { MoneyFlow } from "@/lib/payout/rebill";

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (n: number) => USD.format(n);

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** ticks from the previous value to the new one */
function Money({ value, className }: { value: number; className?: string }) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => usd(v));
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.9, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [mv, value]);
  return <motion.span className={`tabular-nums ${className ?? ""}`}>{text}</motion.span>;
}

export function PoweredByMonk({ mode }: { mode?: "live" | "mock" }) {
  return (
    <a
      href="https://monk.com"
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.06] bg-white/[0.02] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500 transition hover:border-white/10 hover:text-zinc-300"
      title={mode === "mock" ? "Monk AR in demo mode (no API key): invoices are stored locally" : "Invoices created in Monk AR"}
    >
      <span className="grid h-3.5 w-3.5 place-items-center rounded-[4px] bg-zinc-100 text-[9px] font-bold leading-none text-zinc-950">M</span>
      Powered by Monk
      {mode === "mock" && <span className="text-zinc-600">· demo</span>}
    </a>
  );
}

function Arrow() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 rotate-90 text-zinc-600 sm:rotate-0" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const SOURCE_LABEL: Record<string, string> = { cognee: "Cognee", calendar: "calendar", manual: "manual tag" };

export default function MoneyFlowPanel({ initial, pollMs = 3000 }: { initial?: MoneyFlow | null; pollMs?: number }) {
  const [data, setData] = useState<MoneyFlow | null>(initial ?? null);
  const [error, setError] = useState(false);
  const now = useNow();

  // pollMs = 0: the dashboard pushes fresh `initial` data (change stream / router refresh), no polling
  useEffect(() => {
    if (initial) setData(initial);
  }, [initial]);

  useEffect(() => {
    if (pollMs <= 0) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/rebill", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as MoneyFlow;
        if (alive) {
          setData(next);
          setError(false);
        }
      } catch {
        if (alive) setError(true);
      }
    };
    void load();
    const t = setInterval(load, pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pollMs]);

  const out = data?.out ?? 0;
  const back = data?.backIn ?? 0;
  const pct = Math.round((data?.recoveryRate ?? 0) * 100);

  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[#0f1013] p-5 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] sm:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-100">Money out, money back in</h2>
          <p className="mt-1 text-sm text-zinc-500">Client expenses are rebilled the moment we pay them back.</p>
        </div>
        <PoweredByMonk mode={data?.monkMode} />
      </header>

      <div className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3 sm:gap-10">
        <div>
          <div className="text-xs font-medium uppercase tracking-[0.08em] text-zinc-500">Paid to employees</div>
          <Money value={out} className="mt-2 block text-2xl font-semibold text-zinc-100 sm:text-3xl" />
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-[0.08em] text-zinc-500">Rebilled to clients</div>
          <Money value={back} className="mt-2 block text-2xl font-semibold text-emerald-400 sm:text-3xl" />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <div className="flex items-baseline justify-between text-xs font-medium uppercase tracking-[0.08em] text-zinc-500">
            <span>Recovered</span>
            <span className="tabular-nums text-zinc-300">{pct}%</span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <motion.div
              className="h-full rounded-full bg-emerald-400"
              initial={false}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
            />
          </div>
          <div className="mt-2 text-xs text-zinc-500">
            Net cost <Money value={data?.net ?? 0} className="text-zinc-300" />
          </div>
        </div>
      </div>

      {data && data.byClient.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {data.byClient.map((c) => (
            <span key={c.clientId} className="rounded-full bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-300">
              {c.clientName} <span className="tabular-nums text-emerald-400">{usd(c.invoiced)}</span>
            </span>
          ))}
        </div>
      )}

      <ul className="mt-8 divide-y divide-white/[0.05] border-t border-white/[0.06]">
        <AnimatePresence initial={false}>
          {(data?.recent ?? []).map((r) => (
            <motion.li
              key={r.payoutId}
              layout
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 items-center gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-6"
            >
              <div className="flex min-w-0 items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="truncate text-sm text-zinc-200">
                    Paid {r.employeeName.split(" ")[0]} <span className="text-zinc-500">· {r.merchant}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-600">{ago(r.paidAt, now)}</div>
                </div>
                <span className="shrink-0 font-mono text-sm tabular-nums text-zinc-300">−{usd(r.paid)}</span>
              </div>

              <div className="hidden justify-center sm:flex">
                <Arrow />
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {r.rebill ? (
                  <motion.div
                    key="rb"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.4 }}
                    className="flex min-w-0 items-center justify-between gap-4 rounded-xl bg-emerald-400/[0.06] px-3 py-2 ring-1 ring-emerald-400/15"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm text-zinc-100">
                        Invoice {r.rebill.client}
                        {r.rebill.project && <span className="text-zinc-500"> · {r.rebill.project}</span>}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-zinc-500" title={r.rebill.evidence}>
                        {r.rebill.invoiceNumber} · via {SOURCE_LABEL[r.rebill.tagSource] ?? r.rebill.tagSource}
                        {r.rebill.monkStatus === "failed" && <span className="text-rose-400"> · sync failed</span>}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-sm tabular-nums text-emerald-400">+{usd(r.rebill.amount)}</span>
                  </motion.div>
                ) : (
                  <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-zinc-600 sm:px-3">
                    Not billable to a client
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.li>
          ))}
        </AnimatePresence>
        {data && data.recent.length === 0 && (
          <li className="py-10 text-center text-sm text-zinc-600">No payouts yet. The first one shows up here live.</li>
        )}
        {!data && !error && <li className="py-10 text-center text-sm text-zinc-600">Loading…</li>}
        {!data && error && <li className="py-10 text-center text-sm text-zinc-600">Can&apos;t reach the ledger right now. Retrying…</li>}
      </ul>
    </section>
  );
}
