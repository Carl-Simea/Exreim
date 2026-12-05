"use client";

import { motion } from "framer-motion";
import type { ScoreBreakdown } from "../index";

/**
 * One bar per signal: filled = how strongly it fired, track length = its weight.
 * Data: await getScoreBreakdown(tx) from lib/scoring.
 */
export function ScoreBars({ data }: { data: ScoreBreakdown }) {
  const maxW = Math.max(...data.bars.map((b) => b.weight), 0.0001);
  return (
    <div className="space-y-2.5">
      <p className="text-[13px] leading-relaxed text-zinc-300">{data.explanation}</p>
      <ul className="space-y-2">
        {data.bars.map((b, i) => (
          <li key={b.key} className={b.applicable ? "" : "opacity-40"}>
            <div className="flex items-baseline justify-between gap-3 text-[11.5px]">
              <span className="text-zinc-400">{b.label}</span>
              <span className="tabular-nums text-zinc-500">
                {b.applicable ? `+${(b.contribution * 100).toFixed(0)}` : "n/a"}
                <span className="text-zinc-700"> / {(b.weight * 100).toFixed(0)}</span>
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-white/[0.04]" style={{ width: `${(b.weight / maxW) * 100}%` }}>
              <motion.div
                className="h-full rounded-full bg-emerald-400/80"
                initial={{ width: 0 }}
                animate={{ width: `${b.applicable ? b.value * 100 : 0}%` }}
                transition={{ duration: 0.7, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
              />
            </div>
            {b.note && <p className="mt-1 text-[11px] text-zinc-600">{b.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
