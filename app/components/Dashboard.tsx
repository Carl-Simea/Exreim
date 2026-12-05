"use client";

import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { DashboardData, FeedItem, Stats } from "@/lib/dashboard";
import { clockTime, duration, usd } from "@/lib/format";
import { prepareSimulation, resetDemo } from "../actions";
import { Card, CategoryIcon, Ticker, TimeAgo } from "./ui";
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

function Summary({ s }: { s: Stats }) {
  const n = s.paidTodayCount;
  return (
    <div>
      <p className="text-[19px] font-semibold text-zinc-400">Paid back today</p>
      <div className="mt-1 text-[64px] font-semibold leading-none tracking-[-0.035em] sm:text-[88px]">
        <Ticker value={s.paidToday} />
      </div>
      <p className="mt-4 max-w-md text-[17px] leading-relaxed text-zinc-400">
        {n} {n === 1 ? "reimbursement" : "reimbursements"}
        {s.avgSecondsToReimburse != null && <>, <b className="font-semibold text-zinc-100">{duration(s.avgSecondsToReimburse)}</b> on average</>}.{" "}
        {s.autoHandledPct != null && <><b className="font-semibold text-zinc-100">{s.autoHandledPct}%</b> of {s.chargesToday} charges needed no one. </>}
        {s.questionsAsked} {s.questionsAsked === 1 ? "question" : "questions"} sent by text.
      </p>
    </div>
  );
}

type Step = { title: string; detail: React.ReactNode; color: string; done: boolean };

function steps(r: FeedItem): Step[] {
  const green = "#30d158", amber = "#ffd60a", blue = "#0a84ff", gray = "#8e8e93", red = "#ff453a";
  const decided: Step = !r.tier
    ? { title: "Deciding", detail: "Agent is scoring", color: gray, done: false }
    : r.tier === "work"
      ? { title: "Work", detail: "Recognised as expense", color: green, done: true }
      : r.tier === "unsure"
        ? { title: "Unsure", detail: "Employee decides", color: amber, done: true }
        : { title: "Personal", detail: "Left alone", color: gray, done: true };
  const wait = r.paidAt && r.decidedAt ? (new Date(r.paidAt).getTime() - new Date(r.decidedAt).getTime()) / 1000 : null;
  const money: Step = r.paidAt
    ? { title: "Paid", detail: wait != null && wait > 0 ? `${duration(wait)} after deciding` : "Reimbursed", color: green, done: true }
    : r.status === "needs_approval"
      ? { title: "On hold", detail: "Waiting for a manager", color: blue, done: false }
      : r.status === "unsure"
        ? { title: "Asked", detail: "Waiting for a reply", color: amber, done: false }
        : r.status === "personal"
          ? { title: "No payout", detail: "Nothing to pay", color: gray, done: true }
          : r.status === "rejected"
            ? { title: "Rejected", detail: "Not paid", color: red, done: true }
            : { title: "Payout", detail: "Pending", color: gray, done: false };
  return [{ title: "Charged", detail: clockTime(r.timestamp), color: "#f5f5f7", done: true }, decided, money];
}

/** The product in one card: purchase, decision, money. Follows the newest charge. */
function Latest({ r }: { r: FeedItem | undefined }) {
  if (!r) {
    return (
      <Card className="grid min-h-64 place-items-center p-8 text-center text-[17px] text-zinc-500">
        The next charge shows up here.
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden p-6 sm:p-7">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={r.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14 }} transition={{ duration: 0.28 }}>
          <div className="flex items-center gap-4">
            <CategoryIcon category={`${r.category} ${r.merchant}`} size={52} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[22px] font-semibold tracking-tight">{r.merchant}</p>
              <p className="truncate text-[14px] text-zinc-500">
                {r.employeeName}, <TimeAgo iso={r.timestamp} />
              </p>
            </div>
            <p className="text-[28px] font-semibold tracking-tight tabular-nums">{usd(r.amount)}</p>
          </div>
          <ol className="mt-7 grid grid-cols-3 gap-2">
            {steps(r).map((st, i) => (
              <li key={i}>
                <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: st.color }}
                    initial={{ width: 0 }}
                    animate={{ width: st.done ? "100%" : "35%" }}
                    transition={{ duration: 0.45, delay: 0.15 + i * 0.35, ease: "easeOut" }}
                  />
                </div>
                <p className="mt-2.5 text-[17px] font-semibold" style={{ color: st.color }}>{st.title}</p>
                <p className="text-[13px] text-zinc-500">{st.detail}</p>
              </li>
            ))}
          </ol>
          <p className="mt-5 min-h-12 text-[15px] leading-relaxed text-zinc-300">{r.reason}</p>
        </motion.div>
      </AnimatePresence>
    </Card>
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
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      {error && <p className="text-[13px] text-rose-300">{error}</p>}
      <button onClick={reset} disabled={busy} className="h-9 text-[14px] text-sky-300 disabled:opacity-40">
        {resetting ? "Resetting…" : "Reset demo"}
      </button>
      <button
        onClick={simulate}
        disabled={busy}
        className="relative h-9 overflow-hidden rounded-full bg-sky-400 px-4 text-[14px] font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
      >
        {sim && (
          <motion.span
            className="absolute inset-y-0 left-0 bg-white/25"
            initial={{ width: 0 }}
            animate={{ width: `${(sim.sent / sim.total) * 100}%` }}
            transition={{ ease: "linear", duration: 0.3 }}
          />
        )}
        <span className="relative tabular-nums">{sim ? `Simulating ${sim.sent} of ${sim.total}` : "Simulate day"}</span>
      </button>
    </div>
  );
}

function LiveDot({ mode }: { mode: LiveMode }) {
  const label = mode === "change-stream" ? "Live" : mode === "polling" ? "Live" : "Connecting";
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
      <span className="sr-only sm:not-sr-only">{label}</span>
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
    { id: "feed", label: "Activity" },
    { id: "approvals", label: "Approvals", count: data.approvals.length },
    { id: "employee", label: "Employee" },
  ];

  const pages = [
    { href: "/demo", label: "Live demo" },
    { href: data.employee ? `/cash?emp=${data.employee.employee.id}` : "/cash", label: "Cash receipt" },
    { href: "/policy", label: "Policy" },
    { href: "/rebills", label: "Rebills" },
    { href: "/backtest", label: "Backtest" },
    { href: "/checkout", label: "Checkout" },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <nav className="sticky top-0 z-20 border-b border-white/[0.08] bg-black/70 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-13 max-w-5xl items-center gap-3 overflow-x-auto px-4 [scrollbar-width:none] sm:gap-6 sm:px-5">
          <span className="shrink-0 text-[17px] font-semibold tracking-tight">Exreim</span>
          <div className="flex flex-1 justify-end gap-3 sm:gap-6">
            {pages.map((p) => (
              <Link key={p.href} href={p.href} className="text-[13px] text-zinc-400 transition hover:text-zinc-100 sm:text-[14px]">
                {p.label}
              </Link>
            ))}
          </div>
          <LiveDot mode={live} />
        </div>
      </nav>

      <main className="mx-auto max-w-5xl px-5 pb-24">
        <h1 className="sr-only">Exreim</h1>
        <div className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div role="tablist" className="inline-flex self-start rounded-full bg-zinc-900 p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => go({ tab: t.id })}
                className={`relative rounded-full px-4 py-1.5 text-[14px] font-semibold ${tab === t.id ? "text-white" : "text-zinc-500 hover:text-zinc-300"}`}
              >
                {tab === t.id && <motion.span layoutId="segment" className="absolute inset-0 rounded-full bg-zinc-700" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                <span className="relative">
                  {t.label}
                  {t.count ? <span className="ml-1.5 rounded-full bg-sky-400 px-1.5 text-[12px] tabular-nums text-white">{t.count}</span> : null}
                </span>
              </button>
            ))}
          </div>
          <DemoControls />
        </div>

        <section className="mt-6">
          {tab === "feed" && (
            <div className="space-y-8">
              <div className="grid items-center gap-10 py-6 sm:py-8 lg:grid-cols-[1fr_1.1fr]">
                <Summary s={data.stats} />
                <Latest r={data.feed[0]} />
              </div>
              <LiveFeed feed={data.feed} oasisLive={data.oasis === "rofl"} />
              <ActivityChart data={data.activity} />
              <LatencyPanel initial={data.latency} pollMs={3000} />
              {data.moneyFlow && <MoneyFlowPanel initial={data.moneyFlow} pollMs={0} />}
              <ClientGraphPanel />
            </div>
          )}
          {tab === "approvals" && <Approvals items={data.approvals} />}
          {tab === "employee" && (
            <EmployeeView employees={data.employees} detail={data.employee} oasisLive={data.oasis === "rofl"} onSelect={(emp) => go({ emp, tab: "employee" })} />
          )}
        </section>

        <footer className="mt-16 text-center text-[12px] text-zinc-600">Built with MongoDB, Gemini, Twilio and Stripe test mode.</footer>
      </main>
    </MotionConfig>
  );
}
