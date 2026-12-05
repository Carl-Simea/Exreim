"use client";

import { motion } from "framer-motion";
import type { MerchantSourceCard as Card } from "../cards";
import { PoweredBy } from "./PoweredBy";

/**
 * "SQ *JOES COFFEE 4421 → Joe Coffee, café, 0.2 mi from office" + source link.
 * Data: await getMerchantCard(tx) from lib/scoring/dashboard.
 */
export function MerchantSourceCard({ card }: { card: Card }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-xl bg-white/[0.02] p-4 ring-1 ring-inset ring-white/[0.07]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-mono text-[11px] text-zinc-500">{card.raw}</p>
          <p className="mt-1 flex items-center gap-2 text-[15px] font-medium text-zinc-100">
            <span className="text-zinc-600">→</span>
            <span className="truncate">{card.name}</span>
          </p>
          <p className="mt-0.5 text-[12.5px] text-zinc-400">
            {[card.category !== "unknown" ? card.category : null, card.distance].filter(Boolean).join(" · ")}
          </p>
        </div>
        {card.poweredBy && <PoweredBy data={card.poweredBy} className="shrink-0" />}
      </div>

      {card.snippet && <p className="mt-3 line-clamp-2 text-[12px] leading-relaxed text-zinc-500">{card.snippet}</p>}

      <div className="mt-3 flex items-center justify-between gap-3 text-[11.5px]">
        <span className="text-zinc-500">{card.how}</span>
        {card.link && (
          <a
            href={card.link}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-emerald-300/90 underline-offset-4 transition-colors hover:text-emerald-200 hover:underline"
          >
            View source ↗
          </a>
        )}
      </div>
    </motion.div>
  );
}
