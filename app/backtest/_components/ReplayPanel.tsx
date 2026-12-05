"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { PoweredBy } from "@/app/components/ui";
import { usd } from "@/lib/format";
import type { DecisionIndex, ReplayReport } from "@/lib/policy/timemachine";
import type { PolicyResult } from "@/lib/policy/types";

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

export function outcome(r: PolicyResult): string {
  if (r.status === "flagged") return `Held for review (${usd(r.amount)})`;
  if (r.status === "rejected") return `Not paid (${usd(r.amount)})`;
  if (r.status === "partial") return `Paid ${usd(r.approvedAmount)} of ${usd(r.amount)}`;
  return `Paid ${usd(r.approvedAmount)} in full`;
}

/** The three steps of a replay: stored on Archil, re-run in the Archil sandbox, compared. */
export function ReplayPanel({ report, index, showLink = true }: { report: ReplayReport; index?: DecisionIndex; showLink?: boolean }) {
  const steps = [
    index && {
      k: "snap",
      title: "Snapshot saved",
      body: (
        <>
          <span className="font-mono text-zinc-300">{index.storage.key}</span>
          <span className="text-zinc-500"> · {kb(index.storage.bytes)} · sha {index.storage.sha256.slice(0, 8)}</span>
        </>
      ),
    },
    {
      k: "run",
      title: report.sandbox.provider === "archil" ? "Replayed in an Archil sandbox" : "Replayed (local sandbox)",
      body: (
        <span className="text-zinc-500">
          engine <span className="font-mono text-zinc-300">{report.sandbox.runnerHash}</span> · {report.sandbox.ms}ms
          {!report.sameEngine && <span className="text-amber-200"> · decided on engine {report.snapshotEngine}</span>}
        </span>
      ),
    },
  ].filter((s): s is { k: string; title: string; body: React.ReactElement } => Boolean(s));

  return (
    <div className="rounded-xl bg-sky-400/[0.035] p-3.5 ring-1 ring-inset ring-sky-300/15">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] uppercase tracking-wider text-zinc-500">Time machine</p>
        <PoweredBy by="Archil" mock={report.sandbox.provider === "mock"} />
      </div>
      <ol className="mt-2.5 space-y-2">
        {steps.map((s, i) => (
          <motion.li key={s.k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.12 }} className="flex gap-2.5 text-[12px]">
            <span className="mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300/80" />
            <span className="min-w-0 break-words">
              <span className="text-zinc-200">{s.title}</span> <span className="block">{s.body}</span>
            </span>
          </motion.li>
        ))}
        <motion.li initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: steps.length * 0.12 }} className="flex gap-2.5 text-[12px]">
          <span className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${report.match ? "bg-emerald-400" : "bg-rose-400"}`} />
          <span className="min-w-0">
            {report.match ? (
              <span className="text-emerald-300">Identical decision: {outcome(report.replayed)}</span>
            ) : (
              <span className="text-rose-300">Replay differs from the original</span>
            )}
            {!report.match && <Diffs diffs={report.diffs} />}
          </span>
        </motion.li>
      </ol>
      {report.today && (
        <div className="mt-3 border-t border-white/[0.06] pt-2.5 text-[12px]">
          <p className="text-zinc-400">
            Under today&apos;s policy <span className="font-mono text-zinc-500">{report.today.version}</span>:{" "}
            {report.today.diffs.length === 0 ? <span className="text-zinc-300">same decision</span> : <span className="text-amber-200">{outcome(report.today.result)}</span>}
          </p>
          {report.today.diffs.length > 0 && <Diffs diffs={report.today.diffs} />}
        </div>
      )}
      {showLink && index && (
        <Link href={`/backtest/decisions?id=${index.id}`} className="mt-3 inline-block text-[12px] text-sky-300 hover:text-sky-200">
          Open in time machine →
        </Link>
      )}
    </div>
  );
}

function Diffs({ diffs }: { diffs: ReplayReport["diffs"] }) {
  return (
    <span className="mt-1 block space-y-0.5">
      {diffs.map((d) => (
        <span key={d.field} className="block text-zinc-500">
          {d.field}: <span className="text-zinc-400 line-through decoration-zinc-600">{d.then}</span> → <span className="text-zinc-200">{d.now}</span>
        </span>
      ))}
    </span>
  );
}
