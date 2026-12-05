"use client";

import { motion } from "framer-motion";
import { useState } from "react";
import type { ActivityBucket } from "@/lib/sponsors/mongodb-live";
import { usd } from "@/lib/format";
import { Card, PoweredBy } from "./ui";

// Validated for CVD separation on the dark surface (dataviz validator): work + unsure.
// Personal is deliberately neutral gray: it's "not ours", the agent ignores it.
const SERIES = [
  { key: "work", label: "Work", color: "#10b981" },
  { key: "unsure", label: "Asked", color: "#d97706" },
  { key: "personal", label: "Personal", color: "#52525b" },
] as const;

const H = 120; // plot height in px
const GAP = 2; // surface gap between stacked segments

const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }).format(new Date(iso));

export function ActivityChart({ data }: { data: ActivityBucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return null;

  const total = (b: ActivityBucket) => b.work + b.unsure + b.personal;
  const max = Math.max(1, ...data.map(total));
  const charges = data.reduce((s, b) => s + total(b), 0);
  const paid = data.reduce((s, b) => s + b.paidAmount, 0);
  const h = hover != null ? data[hover] : null;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-zinc-300">Last {data.length} days</h2>
          <p className="mt-1 text-xs tabular-nums text-zinc-500">
            {charges.toLocaleString("en-US")} charges scored · {usd(paid)} paid back
          </p>
        </div>
        <PoweredBy by="MongoDB" label="time-series" />
      </div>

      <div className="relative mt-5" onMouseLeave={() => setHover(null)}>
        {/* recessive baseline grid: top + middle */}
        <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-white/[0.05]" />
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/[0.05]" style={{ top: H / 2 }} />
        <span className="pointer-events-none absolute -top-2 right-0 text-[10px] tabular-nums text-zinc-600">{max}</span>

        <div className="flex items-end gap-[3px]" style={{ height: H }} role="img" aria-label={`Charges per day for the last ${data.length} days`}>
          {data.map((b, i) => {
            const n = total(b);
            const segs = SERIES.map((s) => ({ ...s, v: b[s.key] })).filter((s) => s.v > 0);
            return (
              <div
                key={b.at}
                className="flex h-full flex-1 cursor-default flex-col justify-end"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                tabIndex={0}
                aria-label={`${dayLabel(b.at)}: ${b.work} work, ${b.unsure} asked, ${b.personal} personal, ${usd(b.paidAmount)} paid back`}
              >
                <motion.div
                  className="flex flex-col-reverse overflow-hidden rounded-t-[4px]"
                  style={{ gap: GAP, opacity: hover == null || hover === i ? 1 : 0.45 }}
                  initial={{ height: 0 }}
                  animate={{ height: n ? Math.max(3, (n / max) * H) : 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 30, delay: i * 0.012 }}
                >
                  {segs.map((s) => (
                    <div key={s.key} style={{ flexGrow: s.v, flexBasis: 0, minHeight: 1, background: s.color }} />
                  ))}
                </motion.div>
              </div>
            );
          })}
        </div>

        {h && hover != null && (
          <div
            className="pointer-events-none absolute -top-3 z-10 w-44 -translate-y-full rounded-lg border border-white/10 bg-zinc-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
            style={{ left: `clamp(0px, calc(${((hover + 0.5) / data.length) * 100}% - 5.5rem), calc(100% - 11rem))` }}
          >
            <p className="font-medium text-zinc-200">{dayLabel(h.at)}</p>
            {SERIES.map((s) => (
              <p key={s.key} className="mt-1 flex items-center justify-between text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  {s.label}
                </span>
                <span className="tabular-nums text-zinc-200">{h[s.key]}</span>
              </p>
            ))}
            <p className="mt-1.5 flex justify-between border-t border-white/10 pt-1.5 text-zinc-400">
              Paid back <span className="tabular-nums text-zinc-200">{usd(h.paidAmount)}</span>
            </p>
          </div>
        )}
      </div>

      <div className="mt-2 flex justify-between text-[10px] tabular-nums text-zinc-600">
        <span>{dayLabel(data[0].at)}</span>
        <span>Today</span>
      </div>

      <div className="mt-4 flex gap-4 text-xs text-zinc-400">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </Card>
  );
}
