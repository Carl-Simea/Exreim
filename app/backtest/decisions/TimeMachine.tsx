"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Card, PoweredBy, TimeAgo } from "@/app/components/ui";
import { FairnessLine } from "@/app/policy/_components/FairnessLine";
import { usd } from "@/lib/format";
import { PER_DIEM } from "@/lib/policy/cities";
import type { DecisionIndex, DecisionSnapshot, ReplayReport } from "@/lib/policy/timemachine";
import type { PolicyStatus } from "@/lib/policy/types";
import { loadSnapshotAction, replayStored } from "../actions";
import { ReplayPanel, outcome } from "../_components/ReplayPanel";

const STATUS: Record<PolicyStatus, { label: string; cls: string; dot: string }> = {
  approved: { label: "Paid", cls: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/20", dot: "bg-emerald-400" },
  partial: { label: "Trimmed", cls: "text-sky-200 bg-sky-300/10 ring-sky-300/20", dot: "bg-sky-300" },
  flagged: { label: "Held", cls: "text-amber-200 bg-amber-300/10 ring-amber-300/20", dot: "bg-amber-300" },
  rejected: { label: "Rejected", cls: "text-rose-200 bg-rose-400/10 ring-rose-400/20", dot: "bg-rose-400" },
};

export default function TimeMachine({ list, initial, initialId, archilLive }: { list: DecisionIndex[]; initial: DecisionSnapshot | null; initialId: string | null; archilLive: boolean }) {
  const [selected, setSelected] = useState<string | null>(initialId);
  const [snap, setSnap] = useState<DecisionSnapshot | null>(initial);
  const [reports, setReports] = useState<Record<string, ReplayReport | { error: string }>>({});
  const [loading, startLoading] = useTransition();
  const [replaying, setReplaying] = useState(false);
  const index = list.find((d) => d.id === selected) ?? null;

  const select = (id: string) => {
    setSelected(id);
    window.history.replaceState(null, "", `/backtest/decisions?id=${id}`);
    startLoading(async () => setSnap(await loadSnapshotAction(id)));
    if (window.matchMedia("(max-width: 1023px)").matches) document.getElementById("tm-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const replay = async () => {
    if (!selected) return;
    setReplaying(true);
    try {
      const r = await replayStored(selected);
      setReports((m) => ({ ...m, [selected]: r }));
    } catch {
      setReports((m) => ({ ...m, [selected]: { error: "Replay failed. Try again." } }));
    } finally {
      setReplaying(false);
    }
  };
  const report = selected ? reports[selected] : undefined;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-28 pt-10 sm:px-8 sm:pt-14">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          <Link href="/backtest" className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90 hover:text-emerald-300">
            ← Backtest
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-[34px]">Decision time machine</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
            Every decision is frozen with everything that produced it: the charge, the receipt, the calendar match, the score, the exact policy version and the running totals. Replay any of them and get the same answer, to the cent.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-zinc-500">
          <span>{list.length} snapshots</span>
          <PoweredBy by="Archil" mock={!archilLive} />
        </div>
      </header>

      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="overflow-hidden p-0">
          <div className="divide-y divide-white/[0.05]">
            {list.length === 0 && <p className="p-5 text-[13px] text-zinc-500">No decisions yet. They appear here as charges come in.</p>}
            {list.map((d, i) => {
              const st = STATUS[d.status];
              const on = d.id === selected;
              return (
                <motion.button
                  key={d.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(i, 10) * 0.025 }}
                  onClick={() => select(d.id)}
                  className={`grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-3 text-left transition ${on ? "bg-white/[0.04]" : "hover:bg-white/[0.02]"}`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] text-zinc-100">{d.merchant}</p>
                    <p className="truncate text-[12px] text-zinc-500">
                      {d.employeeName ?? d.employeeId ?? "Unknown"} · <TimeAgo iso={d.createdAt} /> · {d.origin}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[14px] font-medium tabular-nums text-zinc-50">{usd(d.status === "flagged" || d.status === "rejected" ? 0 : d.approvedAmount)}</p>
                    <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-medium ring-1 ring-inset ${st.cls}`}>
                      <span className={`h-1 w-1 rounded-full ${st.dot}`} />
                      {st.label}
                    </span>
                  </div>
                </motion.button>
              );
            })}
          </div>
        </Card>

        <div id="tm-detail" className={`min-w-0 scroll-mt-4 space-y-4 transition-opacity ${loading ? "opacity-50" : ""}`}>
          <AnimatePresence mode="wait">
            {snap && index ? (
              <motion.div key={snap.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[12px] text-zinc-500">
                        {new Date(snap.tx.timestamp ?? snap.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {snap.tx.category ?? "uncategorized"}
                      </p>
                      <h2 className="mt-1 truncate text-xl font-semibold text-zinc-50">{snap.tx.merchant}</h2>
                      <p className="mt-1 text-[14px] text-zinc-300">{outcome(snap.result)}</p>
                      <p className="mt-0.5 text-[13px] text-zinc-500 first-letter:uppercase">{snap.result.reason}</p>
                    </div>
                    <button
                      onClick={replay}
                      disabled={replaying}
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-400 px-4 text-[13px] font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:opacity-60"
                    >
                      {replaying ? "Replaying…" : "Replay decision"}
                    </button>
                  </div>
                  <AnimatePresence>
                    {report && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 overflow-hidden">
                        {"error" in report ? <p className="text-[13px] text-rose-300">{report.error}</p> : <ReplayPanel report={report} index={index} showLink={false} />}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Card>

                <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                  <Section title="Charge">
                    <KV k="Amount" v={usd(snap.tx.amount)} />
                    <KV k="Card category" v={snap.tx.category ?? "none"} />
                    <KV k="Employee" v={snap.employee.name ?? snap.employee.id ?? "unknown"} />
                    <KV k="Where" v={snap.ctx.city ? PER_DIEM[snap.ctx.city].label : (snap.tx.lat != null ? `${snap.tx.lat.toFixed(3)}, ${snap.tx.lng?.toFixed(3)}` : "unknown")} />
                    <KV k="Transaction" v={snap.tx.id ?? "n/a"} mono />
                  </Section>

                  <Section title={snap.items ? "Receipt" : "Receipt (card data only)"}>
                    {snap.items?.map((li, i) => {
                      const label = li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name;
                      const out = snap.result.excluded.some((e) => e.item === label);
                      return <KV key={`${label}-${i}`} k={label} v={usd(li.price)} strike={out} />;
                    })}
                    {!snap.items && <p className="text-[12px] text-zinc-500">No itemized receipt was attached.</p>}
                    {snap.receipt && <KV k="Image" v={snap.receipt.key} mono />}
                  </Section>

                  <Section title="Calendar match">
                    <Loose value={snap.calendar} empty="No meeting on the calendar for this charge." />
                  </Section>

                  <Section title="Score breakdown">
                    <Loose value={snap.score} empty="Scored by policy only (no scoring agent record)." />
                  </Section>

                  <Section title="Running totals at the time">
                    <KV k="Spent today" v={usd(snap.ctx.spentToday ?? 0)} />
                    <KV k="On a trip" v={snap.ctx.onTrip ? `yes, ${snap.ctx.tripDay ?? ""} day${snap.ctx.tripCity ? ` in ${PER_DIEM[snap.ctx.tripCity].label}` : ""}` : "no"} />
                    {snap.ctx.onTrip && <KV k="Trip spend so far" v={usd(snap.ctx.tripSpent ?? 0)} />}
                    <KV k="Timezone" v={snap.ctx.timezone ?? "America/New_York"} />
                    {snap.ctx.market && <KV k="Market price" v={`${usd(snap.ctx.market.perUnit)} (${snap.ctx.market.source})`} />}
                  </Section>

                  <Section title="Policy version">
                    <KV k="Rules" v={snap.policy.version} mono />
                    <KV k="Engine" v={snap.engine} mono />
                    <KV k="Compiled by" v={snap.policy.source ?? "unknown"} />
                    <KV k="Stored at" v={index.storage.key} mono />
                    {snap.policy.text && <p className="mt-2 line-clamp-4 whitespace-pre-line text-[12px] leading-relaxed text-zinc-500">{snap.policy.text}</p>}
                  </Section>
                </div>

                {snap.result.fairness && <FairnessLine f={snap.result.fairness} limitPct={snap.rules.marketCheckPct} />}

                <Section title="How it was decided">
                  {snap.result.excluded.length === 0 && snap.result.flags.length === 0 && <p className="text-[13px] text-zinc-300">Within every limit. Paid in full.</p>}
                  {snap.result.excluded.map((e) => (
                    <KV key={`${e.item}-${e.reason}`} k={`− ${e.item} · ${e.reason}`} v={usd(e.amount)} />
                  ))}
                  {snap.result.flags.map((f) => (
                    <p key={f} className="text-[13px] text-amber-200/90">
                      ⏸ {f}
                    </p>
                  ))}
                </Section>
              </motion.div>
            ) : (
              <Card className="p-8 text-center text-[14px] text-zinc-500">Pick a decision to see everything it was based on.</Card>
            )}
          </AnimatePresence>
        </div>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="min-w-0 p-4">
      <p className="mb-2 text-[11px] uppercase tracking-wider text-zinc-500">{title}</p>
      <div className="space-y-1">{children}</div>
    </Card>
  );
}

function KV({ k, v, mono, strike }: { k: string; v: string; mono?: boolean; strike?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 text-[13px] ${strike ? "text-rose-300/80 line-through decoration-rose-400/60" : ""}`}>
      <span className={`${mono ? "shrink-0" : "min-w-0"} ${strike ? "" : "text-zinc-500"}`}>{k}</span>
      <span className={`min-w-0 truncate text-right tabular-nums ${strike ? "" : "text-zinc-200"} ${mono ? "font-mono text-[12px]" : ""}`}>{v}</span>
    </p>
  );
}

/** Other agents' data (calendar, score): shown as key/values, never trusted for money. */
function Loose({ value, empty }: { value: unknown; empty: string }) {
  if (value == null) return <p className="text-[12px] text-zinc-500">{empty}</p>;
  if (typeof value !== "object") return <KV k="value" v={String(value)} />;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v != null).slice(0, 8);
  if (!entries.length) return <p className="text-[12px] text-zinc-500">{empty}</p>;
  return (
    <>
      {entries.map(([k, v]) => (
        <KV key={k} k={k} v={typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : typeof v === "object" ? JSON.stringify(v).slice(0, 60) : String(v)} />
      ))}
    </>
  );
}
