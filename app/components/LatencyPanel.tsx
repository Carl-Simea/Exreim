"use client";

// Buy -> "Paid back" text, measured on every charge. Drop-in for the dashboard:
// <LatencyPanel initial={await latencyReport()} />
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import type { LatencyReport, Stage, TimingSummary } from "@/lib/payout/timing";

const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;

const STAGE_LABEL: Partial<Record<Stage, string>> = {
  scored: "scored",
  work_check_sent: "asked",
  reply_received: "replied",
  receipt_requested: "receipt asked",
  receipt_received: "receipt in",
  policy_checked: "policy",
  manager_requested: "manager asked",
  manager_decided: "manager said yes",
  payout_sent: "paid",
  paid_text_sent: "texted",
};

const PATH_LABEL: Record<TimingSummary["path"], string> = {
  auto: "auto-paid",
  reply: "after Y reply",
  receipt: "after receipt",
  manager: "after manager",
};

function Run({ r, budget }: { r: TimingSummary; budget: number }) {
  // the bar shows system time only; human waits are listed, not drawn
  const scale = Math.max(budget, r.systemMs);
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="py-4"
    >
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0 text-sm text-zinc-300">
          <span className="font-mono text-xs text-zinc-600">{r.transactionId.slice(-6)}</span>{" "}
          <span className="text-zinc-500">{PATH_LABEL[r.path]}</span>
          {r.humanMs > 0 && <span className="text-zinc-600"> · {secs(r.humanMs)} waiting on people</span>}
        </div>
        <div className={`font-mono text-sm tabular-nums ${r.withinBudget ? "text-emerald-400" : "text-amber-400"}`}>{secs(r.systemMs)}</div>
      </div>
      <div className="relative mt-2.5 h-1.5 rounded-full bg-white/[0.06]">
        <motion.div
          className={`absolute inset-y-0 left-0 rounded-full ${r.withinBudget ? "bg-emerald-400" : "bg-amber-400"}`}
          initial={{ width: 0 }}
          animate={{ width: `${(r.systemMs / scale) * 100}%` }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        />
        <div className="absolute inset-y-[-3px] w-px bg-white/20" style={{ left: `${(budget / scale) * 100}%` }} title="5s budget" />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-600">
        {r.stages
          .filter((s) => s.stage !== "charge_received" && STAGE_LABEL[s.stage])
          .map((s) => (
            <span key={s.stage}>
              {STAGE_LABEL[s.stage]} <span className="tabular-nums text-zinc-500">+{secs(s.atMs)}</span>
            </span>
          ))}
      </div>
    </motion.li>
  );
}

export default function LatencyPanel({ initial, pollMs = 3000 }: { initial?: LatencyReport | null; pollMs?: number }) {
  const [data, setData] = useState<LatencyReport | null>(initial ?? null);

  // server re-renders (change stream) hand us fresh numbers
  useEffect(() => {
    if (initial) setData(initial);
  }, [initial]);

  useEffect(() => {
    if (pollMs <= 0) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/latency?limit=8", { cache: "no-store" });
        if (res.ok && alive) setData((await res.json()) as LatencyReport);
      } catch {
        // keep showing the last numbers
      }
    };
    void load();
    const t = setInterval(load, pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pollMs]);

  const budget = data?.budgetMs ?? 5000;
  const rate = data?.withinBudgetRate;

  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[#0f1013] p-5 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] sm:p-8">
      <header>
        <h2 className="text-[15px] font-semibold tracking-tight text-zinc-100">Buy to &ldquo;Paid back&rdquo;</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Our time on every charge, from the card swipe to the text. Time spent waiting on people is split out.
        </p>
      </header>

      <div className="mt-8 grid grid-cols-3 gap-6 sm:gap-10">
        {[
          ["Median", data?.p50Ms != null ? secs(data.p50Ms) : "–"],
          ["p95", data?.p95Ms != null ? secs(data.p95Ms) : "–"],
          ["Under 5s", rate != null ? `${Math.round(rate * 100)}%` : "–"],
        ].map(([label, value]) => (
          <div key={label}>
            <div className="text-xs font-medium uppercase tracking-[0.08em] text-zinc-500">{label}</div>
            <div className="mt-2 text-2xl font-semibold tabular-nums text-zinc-100 sm:text-3xl">{value}</div>
          </div>
        ))}
      </div>

      <ul className="mt-8 divide-y divide-white/[0.05] border-t border-white/[0.06]">
        <AnimatePresence initial={false}>
          {(data?.recent ?? []).slice(0, 8).map((r) => (
            <Run key={r.transactionId} r={r} budget={budget} />
          ))}
        </AnimatePresence>
        {data && data.recent.length === 0 && (
          <li className="py-10 text-center text-sm text-zinc-600">Make a purchase on /checkout and the timing shows up here.</li>
        )}
      </ul>
    </section>
  );
}
