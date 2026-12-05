"use client";

import { AnimatePresence, motion } from "framer-motion";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { DashboardData, Stats } from "@/lib/dashboard";
import { duration } from "@/lib/format";
import { prepareSimulation, resetDemo } from "../actions";
import { Card, Ticker } from "./ui";
import { Approvals, EmployeeView, LiveFeed } from "./views";
import MoneyFlowPanel from "./MoneyFlowPanel";
import ClientGraphPanel from "./ClientGraphPanel";
import LatencyPanel from "./LatencyPanel";
import { ActivityChart } from "./ActivityChart";

export type Tab = "feed" | "approvals" | "employee";

const POLL_MS = 2000;
const SIM_SPREAD_MS = 30_000;

export type LiveMode = "connecting" | "change-stream" | "polling";

/**
 * Live updates. Primary: /api/stream (MongoDB change stream -> server-sent events); each change
 * triggers one debounced server re-render. Fallback: poll every 2s if the stream keeps failing
 * or the server says change streams aren't available.
 */
function useLiveUpdates(): LiveMode {
  const router = useRouter();
  const [mode, setMode] = useState<LiveMode>("connecting");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        router.refresh();
      }, 120);
    };

    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      setMode("polling");
      poll ??= setInterval(() => document.visibilityState === "visible" && router.refresh(), POLL_MS);
    };

    if (typeof EventSource === "undefined") {
      startPolling();
      return () => {
        if (poll) clearInterval(poll);
      };
    }

    let failures = 0;
    const es = new EventSource("/api/stream");
    es.addEventListener("mode", (ev) => {
      try {
        const m = (JSON.parse((ev as MessageEvent<string>).data) as { mode: string }).mode;
        // server-side polling still pushes events, but label it honestly
        setMode(m === "change-stream" ? "change-stream" : "polling");
        failures = 0;
      } catch {
        // ignore malformed
      }
    });
    es.addEventListener("change", () => {
      failures = 0;
      refresh();
    });
    es.onerror = () => {
      // EventSource reconnects by itself (server closes every ~50s); give up after repeated failures
      if (++failures >= 4) {
        es.close();
        startPolling();
      }
    };
    return () => {
      es.close();
      if (poll) clearInterval(poll);
      if (timer) clearTimeout(timer);
    };
  }, [router]);

  return mode;
}

function StatCards({ s }: { s: Stats }) {
  const cards = [
    {
      label: "Paid back today",
      node: <Ticker value={s.paidToday} />,
      sub: `${s.paidTodayCount} ${s.paidTodayCount === 1 ? "reimbursement" : "reimbursements"}`,
      accent: true,
    },
    {
      label: "Avg time to reimburse",
      node: s.avgSecondsToReimburse == null ? <span>–</span> : <Ticker value={s.avgSecondsToReimburse} format={duration} />,
      sub: "charge to money in account",
    },
    {
      label: "Auto-handled",
      node: s.autoHandledPct == null ? <span>–</span> : <Ticker value={s.autoHandledPct} format={(n) => `${Math.round(n)}%`} />,
      sub: `of ${s.chargesToday} charges today, no human`,
    },
    {
      label: "Questions asked",
      node: <Ticker value={s.questionsAsked} format={(n) => String(Math.round(n))} />,
      sub: "one-tap texts to employees",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((c) => (
        <Card key={c.label} className={`p-5 ${c.accent ? "border-emerald-400/20 bg-gradient-to-b from-emerald-400/[0.07] to-transparent" : ""}`}>
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">{c.label}</p>
          <div className={`mt-3 text-2xl font-semibold tracking-tight sm:text-[32px] ${c.accent ? "text-emerald-300" : "text-zinc-100"}`}>
            {c.node}
          </div>
          <p className="mt-1.5 text-xs text-zinc-500">{c.sub}</p>
        </Card>
      ))}
    </div>
  );
}

function DemoControls() {
  const router = useRouter();
  const [resetting, startReset] = useTransition();
  const [sim, setSim] = useState<{ sent: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  useEffect(() => () => void (cancelled.current = true), []);

  const reset = () =>
    startReset(async () => {
      setError(null);
      const r = await resetDemo();
      if (!r.ok) setError(r.error);
      router.refresh();
    });

  const simulate = useCallback(async () => {
    setError(null);
    const prep = await prepareSimulation();
    if (!prep.ok) return setError(prep.error);
    const charges = prep.charges;
    const gap = SIM_SPREAD_MS / charges.length;
    setSim({ sent: 0, total: charges.length });
    for (let i = 0; i < charges.length && !cancelled.current; i++) {
      try {
        const res = await fetch("/api/charge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(charges[i]),
        });
        if (!res.ok) setError(`charge ${i + 1} failed (${res.status})`);
      } catch {
        setError(`charge ${i + 1} failed (network)`);
      }
      setSim({ sent: i + 1, total: charges.length });
      router.refresh();
      if (i < charges.length - 1) await new Promise((r) => setTimeout(r, gap));
    }
    setTimeout(() => setSim(null), 1500);
  }, [router]);

  const busy = resetting || sim != null;
  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <div className="flex gap-2">
        <button
          onClick={reset}
          disabled={busy}
          className="h-9 rounded-lg border border-white/10 px-3.5 text-sm font-medium text-zinc-300 transition hover:bg-white/5 disabled:opacity-40"
        >
          {resetting ? "Resetting…" : "Demo reset"}
        </button>
        <button
          onClick={simulate}
          disabled={busy}
          className="relative h-9 overflow-hidden rounded-lg bg-emerald-400 px-3.5 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-300 disabled:cursor-default"
        >
          {sim && (
            <motion.span
              className="absolute inset-y-0 left-0 bg-emerald-200/60"
              initial={{ width: 0 }}
              animate={{ width: `${(sim.sent / sim.total) * 100}%` }}
              transition={{ ease: "linear", duration: 0.3 }}
            />
          )}
          <span className="relative tabular-nums">{sim ? `Simulating ${sim.sent}/${sim.total}` : "Simulate day"}</span>
        </button>
      </div>
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

function LiveDot({ mode }: { mode: LiveMode }) {
  const label = mode === "change-stream" ? "Live" : mode === "polling" ? "Live · polling" : "Connecting";
  const color = mode === "connecting" ? "bg-zinc-500" : "bg-emerald-400";
  return (
    <span
      className="inline-flex items-center gap-2 text-xs text-zinc-500"
      title={mode === "change-stream" ? "Streaming from MongoDB Atlas change streams" : mode === "polling" ? "Change streams unavailable, polling every 2s" : ""}
    >
      <span className="relative flex h-2 w-2">
        {mode !== "connecting" && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${color}`} />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
      </span>
      {label}
    </span>
  );
}

export default function Dashboard({ data, tab }: { data: DashboardData; tab: Tab }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const live = useLiveUpdates();

  const go = (next: Partial<{ tab: Tab; emp: string }>) => {
    const q = new URLSearchParams(params.toString());
    if (next.tab) q.set("tab", next.tab);
    if (next.emp) q.set("emp", next.emp);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "feed", label: "Live feed" },
    { id: "approvals", label: "Approvals", count: data.approvals.length },
    { id: "employee", label: "Employee view" },
  ];

  return (
    <main className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-8 sm:pt-12">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-400 text-sm font-bold text-emerald-950">E</div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Exreim</h1>
            <LiveDot mode={live} />
            <a href="/demo" className="ml-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[12px] font-medium text-emerald-300 hover:bg-emerald-500/25">Live demo →</a>
          </div>
          <p className="mt-2 text-sm text-zinc-500">Spots work charges and pays people back in seconds. No receipts, no expense reports.</p>
        </div>
        <DemoControls />
      </header>

      <section className="mt-10">
        <StatCards s={data.stats} />
      </section>

      <nav className="mt-10 flex gap-1 border-b border-white/[0.06]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => go({ tab: t.id })}
            className={`relative px-3 pb-3 pt-1 text-sm font-medium transition ${tab === t.id ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
          >
            {t.label}
            {t.count ? (
              <span className="ml-1.5 rounded-full bg-sky-400/15 px-1.5 py-0.5 text-[11px] tabular-nums text-sky-300">{t.count}</span>
            ) : null}
            {tab === t.id && <motion.span layoutId="tab-underline" className="absolute inset-x-2 -bottom-px h-px bg-emerald-400" />}
          </button>
        ))}
      </nav>

      <AnimatePresence mode="wait">
        <motion.section
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18 }}
          className="mt-6"
        >
          {tab === "feed" && (
            <div className="space-y-4">
              <ActivityChart data={data.activity} />
              <LatencyPanel initial={data.latency} pollMs={3000} />
              {data.moneyFlow && <MoneyFlowPanel initial={data.moneyFlow} pollMs={0} />}
              <LiveFeed feed={data.feed} oasisLive={data.oasis === "rofl"} />
              <ClientGraphPanel />
            </div>
          )}
          {tab === "approvals" && <Approvals items={data.approvals} />}
          {tab === "employee" && (
            <EmployeeView employees={data.employees} detail={data.employee} oasisLive={data.oasis === "rofl"} onSelect={(emp) => go({ emp, tab: "employee" })} />
          )}
        </motion.section>
      </AnimatePresence>
    </main>
  );
}
