"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Card, PoweredBy, Ticker, TimeAgo } from "@/app/components/ui";
import { FairnessLine } from "@/app/policy/_components/FairnessLine";
import { usd } from "@/lib/format";
import type { PolicyWarning } from "@/lib/policy/lint";
import type { PolicyRules, PolicyStatus } from "@/lib/policy/types";
import { publishPolicy } from "../policy/actions";
import { rerunBacktest, snapshotAndReplay, verifyInSandbox, type RerunResult, type SnapshotReplay, type VerifyResult } from "./actions";
import { ReplayPanel } from "./_components/ReplayPanel";
import type { BacktestRow, BacktestView } from "./run";

type Live = { gemini: boolean; archil: boolean; nimble: boolean; mongo: boolean };
type Tab = "all" | PolicyStatus;

const STATUS: Record<PolicyStatus, { label: string; cls: string; dot: string }> = {
  approved: { label: "Paid", cls: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/20", dot: "bg-emerald-400" },
  partial: { label: "Trimmed", cls: "text-sky-200 bg-sky-300/10 ring-sky-300/20", dot: "bg-sky-300" },
  flagged: { label: "Held", cls: "text-amber-200 bg-amber-300/10 ring-amber-300/20", dot: "bg-amber-300" },
  rejected: { label: "Rejected", cls: "text-rose-200 bg-rose-400/10 ring-rose-400/20", dot: "bg-rose-400" },
};
const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "Worth a look" },
  { key: "partial", label: "Trimmed" },
  { key: "flagged", label: "Held" },
  { key: "rejected", label: "Rejected" },
  { key: "approved", label: "Paid in full" },
];
const count = (n: number) => n.toLocaleString("en-US");

export default function Backtest({ initialText, initialRules, initialWarnings, initialView, live }: {
  initialText: string;
  initialRules: PolicyRules;
  initialWarnings: PolicyWarning[];
  initialView: BacktestView;
  live: Live;
}) {
  const baseline = initialView.summary;
  const [text, setText] = useState(initialText);
  const [state, setState] = useState<Omit<RerunResult, "compileMs"> & { compileMs: number | null }>({
    view: initialView,
    rules: initialRules,
    warnings: initialWarnings,
    source: "gemini",
    compileMs: null,
  });
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [verify, setVerify] = useState<VerifyResult | null>(null);
  const [verifying, startVerify] = useTransition();
  const [geminiRunning, startGemini] = useTransition();
  const [publishing, startPublish] = useTransition();
  const [published, setPublished] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);
  const first = useRef(true);

  // Live rerun while typing: local compile + 60-day replay on the server, debounced.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await rerunBacktest({ text, mode: "fast" });
        if (id === reqId.current) {
          setState(r);
          setVerify(null);
          setError(null);
        }
      } catch {
        if (id === reqId.current) setError("Couldn't rerun. Check your connection and keep typing.");
      } finally {
        if (id === reqId.current) setBusy(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [text]);

  const v = state.view;
  const s = v.summary;
  const dirty = text.trim() !== initialText.trim();
  const delta = s.paid - baseline.paid;

  function runGemini() {
    const id = ++reqId.current;
    startGemini(async () => {
      try {
        const r = await rerunBacktest({ text, mode: "gemini" });
        if (id === reqId.current) {
          setState(r);
          setVerify(null);
          setError(r.source === "gemini" ? null : `Gemini unavailable${r.error ? ` (${r.error})` : ""}: used the local parser.`);
        }
      } catch {
        setError("Gemini compile failed. Results use the local parser.");
      }
    });
  }

  function runVerify() {
    startVerify(async () => {
      try {
        setVerify(await verifyInSandbox(state.rules));
      } catch {
        setError("Sandbox run failed.");
      }
    });
  }

  function publish() {
    startPublish(async () => {
      try {
        const r = await publishPolicy(text);
        setPublished(r.updatedAt);
      } catch {
        setError("Couldn't publish the policy.");
      }
    });
  }

  return (
    <main className="mx-auto max-w-6xl px-5 pb-28 pt-10 sm:px-8 sm:pt-14">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">Backtest</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-[34px]">Can I trust this agent?</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
            Every work charge from the last 60 days, replayed against this policy before it goes live. Edit the words and watch the money move. Nothing is paid or saved.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-500">
          <span>
            {count(s.count)} work charges · {count(v.meta.employees)} people
          </span>
          <PoweredBy by="MongoDB" mock={!live.mongo} />
        </div>
      </header>

      {v.meta.note && <p className="mt-4 text-[13px] text-amber-200/80">{v.meta.note}</p>}

      {/* policy */}
      <Card className="mt-8 p-1.5">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div>
            <div className="flex items-center justify-between px-3.5 pt-3">
              <label htmlFor="bt-policy" className="text-[13px] font-medium text-zinc-300">
                Policy
              </label>
              <span className="flex items-center gap-2 text-[11px] text-zinc-500">
                {busy || geminiRunning ? (
                  <>
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Replaying {count(s.count)} charges…
                  </>
                ) : (
                  <>Replayed in {v.ms}ms</>
                )}
              </span>
            </div>
            <textarea
              id="bt-policy"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              spellCheck={false}
              className="block w-full resize-y bg-transparent px-3.5 py-2.5 text-[14px] leading-[1.7] text-zinc-100 outline-none"
            />
          </div>
          <div className="flex flex-col justify-between gap-3 border-t border-white/[0.05] p-3.5 lg:border-l lg:border-t-0">
            <div className="space-y-1.5 text-[12px] text-zinc-500">
              <p className="flex items-center justify-between">
                Compiled by
                <span className="text-zinc-300">{state.source === "gemini" ? "Gemini" : state.source === "local" ? "local parser" : "defaults"}</span>
              </p>
              <p className="flex items-center justify-between">
                Ambiguities <span className={state.warnings.length ? "text-amber-200" : "text-emerald-300"}>{state.warnings.length}</span>
              </p>
              {state.warnings.slice(0, 2).map((w) => (
                <p key={w.message} className="leading-snug text-amber-200/70">
                  {w.message}
                </p>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <button
                onClick={runGemini}
                disabled={geminiRunning}
                className="flex h-9 items-center justify-center gap-2 rounded-xl text-[13px] font-medium text-zinc-200 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.04] disabled:opacity-60"
              >
                {geminiRunning ? "Compiling with Gemini…" : "Compile with Gemini"}
                <PoweredBy by="Gemini" mock={!live.gemini} />
              </button>
              <button
                onClick={publish}
                disabled={publishing || !dirty}
                className="h-9 rounded-xl bg-emerald-400 text-[13px] font-semibold text-emerald-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-zinc-500"
              >
                {publishing ? "Publishing…" : published ? "Published" : "Publish this policy"}
              </button>
              {published && (
                <p className="text-center text-[11px] text-zinc-500">
                  Live <TimeAgo iso={published} /> · <Link className="underline decoration-zinc-700 underline-offset-2 hover:text-zinc-300" href="/policy">view rules</Link>
                </p>
              )}
            </div>
          </div>
        </div>
      </Card>
      {error && <p className="mt-3 text-[13px] text-amber-200/80">{error}</p>}

      {/* KPIs */}
      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card className="col-span-2 p-5 lg:col-span-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">Would have paid</p>
          <p className="mt-2 text-[28px] font-semibold leading-none text-emerald-300">
            <Ticker value={s.paid} />
          </p>
          <p className="mt-2 text-[12px] text-zinc-500">
            of {usd(s.charged)} work spend
            {dirty && Math.abs(delta) >= 0.01 && (
              <span className={`ml-1.5 tabular-nums ${delta > 0 ? "text-emerald-300" : "text-rose-300"}`}>
                {delta > 0 ? "+" : "−"}
                {usd(Math.abs(delta))} vs live
              </span>
            )}
          </p>
        </Card>
        <Kpi label="Paid in full" n={s.approved.count} amount={s.approved.amount} dot={STATUS.approved.dot} />
        <Kpi label="Trimmed" n={s.partial.count} amount={s.partial.trimmed} amountLabel="held back" dot={STATUS.partial.dot} />
        <Kpi label="Held for review" n={s.flagged.count} amount={s.flagged.amount} dot={STATUS.flagged.dot} />
        <Kpi label="Rejected" n={s.rejected.count} amount={s.rejected.amount} dot={STATUS.rejected.dot} />
      </section>

      {/* weekly + reasons */}
      <section className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-medium text-zinc-300">Week by week</p>
            <Legend />
          </div>
          <Weeks weeks={v.weeks} />
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-medium text-zinc-300">Why money was held back</p>
          <ul className="mt-3 space-y-2.5">
            <AnimatePresence initial={false}>
              {s.topReasons.slice(0, 6).map((r) => (
                <motion.li key={r.reason} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="min-w-0 truncate text-zinc-300 first-letter:uppercase">{r.reason}</span>
                  <span className="shrink-0 tabular-nums text-zinc-500">
                    {count(r.count)}× {r.amount > 0 && <span className="text-zinc-300">{usd(r.amount)}</span>}
                  </span>
                </motion.li>
              ))}
            </AnimatePresence>
            {s.topReasons.length === 0 && <li className="text-[13px] text-zinc-500">Everything was paid in full.</li>}
          </ul>
        </Card>
      </section>

      {/* categories */}
      <Card className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-[13px]">
          <thead className="text-[11px] uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-5 py-3 text-left font-medium">Category</th>
              <th className="px-5 py-3 text-right font-medium">Charges</th>
              <th className="px-5 py-3 text-right font-medium">Charged</th>
              <th className="px-5 py-3 text-right font-medium">Would pay</th>
              <th className="w-[28%] px-5 py-3 font-medium" />
            </tr>
          </thead>
          <tbody>
            {s.byCategory.map((c) => (
              <tr key={c.name} className="border-t border-white/[0.04]">
                <td className="px-5 py-2.5 capitalize text-zinc-200">{c.name}</td>
                <td className="px-5 py-2.5 text-right tabular-nums text-zinc-400">{count(c.count)}</td>
                <td className="px-5 py-2.5 text-right tabular-nums text-zinc-400">{usd(c.charged)}</td>
                <td className="px-5 py-2.5 text-right tabular-nums text-zinc-100">{usd(c.paid)}</td>
                <td className="px-5 py-2.5">
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                    <motion.div className="h-full rounded-full bg-emerald-400/80" initial={false} animate={{ width: `${c.charged ? (c.paid / c.charged) * 100 : 0}%` }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* decisions */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-medium text-zinc-200">Every decision, with its reason</h2>
          <div className="-mx-1 flex gap-1 overflow-x-auto px-1">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`relative shrink-0 rounded-lg px-3 py-1.5 text-[12px] transition ${tab === t.key ? "text-zinc-50" : "text-zinc-500 hover:text-zinc-300"}`}
              >
                {tab === t.key && <motion.span layoutId="bt-tab" className="absolute inset-0 rounded-lg bg-white/[0.07]" transition={{ duration: 0.25 }} />}
                <span className="relative">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
        <Card className="mt-3 divide-y divide-white/[0.04] overflow-hidden">
          <AnimatePresence initial={false} mode="popLayout">
            {v.rows[tab].map((r, i) => (
              <DecisionRow key={`${tab}-${r.id}`} row={r} index={i} rules={state.rules} text={text} />
            ))}
          </AnimatePresence>
          {v.rows[tab].length === 0 && <p className="px-5 py-12 text-center text-[13px] text-zinc-500">No charges here under this policy.</p>}
        </Card>
        <p className="mt-3 text-[12px] text-zinc-500">
          {count(v.skipped.count)} personal charges ({usd(v.skipped.amount)}) skipped: the scoring agent never sends personal spend to policy.
          {v.meta.receipts.simulated > 0 && ` ${count(v.meta.receipts.simulated)} receipts are simulated from the charge.`}
          {v.meta.source === "sample" && " Showing the built-in sample dataset."}
        </p>
      </section>

      {/* sandbox */}
      <Card className="mt-8 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-xl">
            <div className="flex items-center gap-2">
              <p className="text-[13px] font-medium text-zinc-200">Verify in an isolated sandbox</p>
              <PoweredBy by="Archil" mock={!live.archil} />
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
              Ships the same engine and these charges to an Archil sandbox, reruns them there, and checks the totals match to the cent.
            </p>
          </div>
          <div className="flex items-center gap-2">
          <Link href="/backtest/decisions" className="flex h-9 items-center rounded-xl px-4 text-[13px] font-medium text-sky-300 ring-1 ring-inset ring-sky-300/20 transition hover:bg-sky-400/[0.06]">
            Time machine →
          </Link>
          <button
            onClick={runVerify}
            disabled={verifying}
            className="h-9 rounded-xl px-4 text-[13px] font-medium text-zinc-200 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.04] disabled:opacity-60"
          >
            {verifying ? "Running in sandbox…" : "Run in sandbox"}
          </button>
          </div>
        </div>
        <AnimatePresence>
          {verify && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="mt-4 grid gap-3 rounded-xl bg-white/[0.02] p-4 text-[13px] ring-1 ring-inset ring-white/[0.05] sm:grid-cols-4">
                <Stat label="Result" value={verify.match ? "Identical" : "Mismatch"} tone={verify.match ? "ok" : "bad"} />
                <Stat label="Sandbox paid" value={usd(verify.paid)} />
                <Stat label="Engine" value={verify.runnerHash} mono />
                <Stat label="Time" value={`${verify.computeMs}ms compute · ${verify.ms}ms total`} />
              </div>
              <p className="mt-2 text-[12px] text-zinc-500">{verify.log.join(" · ")}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>

      <footer className="mt-10 flex flex-wrap items-center gap-2 text-[11px] text-zinc-600">
        <PoweredBy by="Gemini" mock={!live.gemini} />
        <PoweredBy by="Nimble" mock={!live.nimble} />
        <PoweredBy by="Archil" mock={!live.archil} />
        <PoweredBy by="MongoDB" mock={!live.mongo} />
        <span className="ml-1">Money is decided by code in lib/policy, never by a model.</span>
      </footer>
    </main>
  );
}

function Kpi({ label, n, amount, amountLabel, dot }: { label: string; n: number; amount: number; amountLabel?: string; dot: string }) {
  return (
    <Card className="p-5">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
        {label}
      </p>
      <p className="mt-2 text-[22px] font-semibold leading-none text-zinc-50">
        <Ticker value={n} format={(x) => count(Math.round(x))} />
      </p>
      <p className="mt-2 text-[12px] tabular-nums text-zinc-500">
        <Ticker value={amount} /> {amountLabel}
      </p>
    </Card>
  );
}

function Stat({ label, value, tone, mono }: { label: string; value: string; tone?: "ok" | "bad"; mono?: boolean }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-zinc-500">{label}</p>
      <p className={`mt-1 tabular-nums ${mono ? "font-mono text-[12px]" : ""} ${tone === "ok" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : "text-zinc-100"}`}>
        {tone === "ok" && "✓ "}
        {value}
      </p>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-[11px] text-zinc-500">
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-emerald-400/80" />Paid</span>
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-amber-300/70" />Held</span>
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-zinc-600" />Not paid</span>
    </div>
  );
}

function Weeks({ weeks }: { weeks: BacktestView["weeks"] }) {
  const max = Math.max(1, ...weeks.map((w) => w.paid + w.trimmed + w.held));
  return (
    <div className="mt-5 flex h-40 items-end gap-2">
      {weeks.map((w) => {
        const total = w.paid + w.trimmed + w.held;
        return (
          <div key={w.start} className="group flex h-full min-w-0 flex-1 flex-col justify-end" title={`Week of ${new Date(w.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}: paid ${usd(w.paid)}, held ${usd(w.held)}, not paid ${usd(w.trimmed)}`}>
            <motion.div className="flex flex-col-reverse overflow-hidden rounded-md" initial={false} animate={{ height: `${(total / max) * 100}%` }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}>
              <div className="bg-emerald-400/80" style={{ height: `${total ? (w.paid / total) * 100 : 0}%` }} />
              <div className="bg-amber-300/70" style={{ height: `${total ? (w.held / total) * 100 : 0}%` }} />
              <div className="bg-zinc-600" style={{ height: `${total ? (w.trimmed / total) * 100 : 0}%` }} />
            </motion.div>
            <p className="mt-1.5 truncate text-center text-[10px] text-zinc-600">{new Date(w.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>
          </div>
        );
      })}
    </div>
  );
}

function DecisionRow({ row: r, index, rules, text }: { row: BacktestRow; index: number; rules: PolicyRules; text: string }) {
  const [open, setOpen] = useState(false);
  const [replay, setReplay] = useState<SnapshotReplay | null>(null);
  const [replaying, setReplaying] = useState(false);
  const marketPct = rules.marketCheckPct;
  const runReplay = async () => {
    setReplaying(true);
    try {
      setReplay(await snapshotAndReplay({ txId: r.id, rules, text }));
    } catch {
      setReplay({ error: "Replay failed. Try again." });
    } finally {
      setReplaying(false);
    }
  };
  const st = STATUS[r.status];
  const cut = new Set(r.excluded.map((e) => e.item));
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, delay: Math.min(index, 12) * 0.015 }}>
      <button onClick={() => setOpen((o) => !o)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3.5 text-left transition hover:bg-white/[0.02] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_auto_auto]">
        <div className="min-w-0">
          <p className="truncate text-[14px] text-zinc-100">{r.merchant}</p>
          <p className="truncate text-[12px] text-zinc-500">
            {r.employee} · <TimeAgo iso={r.ts} />
            {r.onTrip && r.perDiemCity && <span className="text-emerald-300/70"> · trip</span>}
            {r.fairness && (
              <span className={r.fairness.verdict === "high" ? "text-amber-200/80" : "text-zinc-400"}>
                {" "}
                · market {r.fairness.pct > 0 ? "+" : ""}
                {r.fairness.pct}%
              </span>
            )}
          </p>
        </div>
        <p className="col-span-2 row-start-2 truncate text-[12px] text-zinc-400 first-letter:uppercase sm:col-span-1 sm:row-start-auto sm:text-[13px]">{r.reason}</p>
        <span className={`hidden items-center gap-1.5 justify-self-start rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset sm:inline-flex ${st.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
          {st.label}
        </span>
        <div className="col-start-2 row-start-1 text-right sm:col-start-auto sm:row-start-auto">
          <p className="text-[14px] font-medium tabular-nums text-zinc-50">{usd(r.status === "flagged" || r.status === "rejected" ? 0 : r.approved)}</p>
          <p className="text-[11px] tabular-nums text-zinc-500">{r.approved !== r.amount || r.status === "flagged" || r.status === "rejected" ? `of ${usd(r.amount)}` : r.category ?? ""}</p>
        </div>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
              <div className="rounded-xl bg-black/20 p-3.5 font-mono text-[12px] ring-1 ring-inset ring-white/[0.05]">
                <p className="mb-2 text-[11px] uppercase tracking-wider text-zinc-500">{r.items ? "Receipt" : "Card data only"}</p>
                {r.items?.map((li, i) => {
                  const label = li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name;
                  const out = cut.has(label);
                  return (
                    <p key={`${label}-${i}`} className={`flex justify-between gap-3 py-0.5 ${out ? "text-rose-300/80 line-through decoration-rose-400/60" : "text-zinc-300"}`}>
                      <span className="truncate">{label}</span>
                      <span className="tabular-nums">{usd(li.price)}</span>
                    </p>
                  );
                })}
                <p className="mt-2 flex justify-between border-t border-white/[0.06] pt-2 text-zinc-100">
                  <span>Charged</span>
                  <span className="tabular-nums">{usd(r.amount)}</span>
                </p>
              </div>
              <div className="space-y-2 text-[13px]">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500">How it was decided</p>
                {r.fairness && <FairnessLine f={r.fairness} limitPct={marketPct} />}
                {r.excluded.length === 0 && r.flags.length === 0 && <p className="text-zinc-300">Within every limit{r.category ? ` for ${r.category}` : ""}. Paid in full.</p>}
                {r.excluded.map((e) => (
                  <p key={`${e.item}-${e.reason}`} className="flex justify-between gap-3">
                    <span className="text-zinc-300">
                      <span className="text-rose-300">−</span> {e.item}
                      <span className="text-zinc-500"> · {e.reason}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-zinc-400">{usd(e.amount)}</span>
                  </p>
                ))}
                {r.flags.filter((f) => !(r.fairness && /market rate/.test(f))).map((f) => (
                  <p key={f} className="text-amber-200/90">
                    ⏸ {f}
                  </p>
                ))}
                {r.label === "unsure" && <p className="text-zinc-500">Scoring was unsure: the employee would be texted Y/N first.</p>}
                <div className="pt-1">
                  {replay && "report" in replay ? (
                    <ReplayPanel report={replay.report} index={replay.index} />
                  ) : (
                    <button
                      onClick={runReplay}
                      disabled={replaying}
                      className="inline-flex items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-1.5 text-[12px] text-zinc-200 ring-1 ring-inset ring-white/[0.08] transition hover:bg-white/[0.07] disabled:opacity-60"
                    >
                      <span className={`h-1.5 w-1.5 rounded-full bg-sky-300 ${replaying ? "animate-pulse" : ""}`} />
                      {replaying ? "Snapshotting and replaying…" : "Snapshot + replay decision"}
                    </button>
                  )}
                  {replay && "error" in replay && <p className="mt-1.5 text-[12px] text-rose-300">{replay.error}</p>}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
