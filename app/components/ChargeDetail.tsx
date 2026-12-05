"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { MerchantSourceCard } from "@/lib/scoring/ui/MerchantSourceCard";
import { ScoreBars } from "@/lib/scoring/ui/ScoreBars";
import { explainCharge, type ChargeExplanation } from "../actions";

/** Lazy "why this tier" panel: agent B's per-signal bars + merchant source card, fetched on first open. */
export function ChargeDetail({ id, open }: { id: string; open: boolean }) {
  const [data, setData] = useState<ChargeExplanation | null>(null);

  useEffect(() => {
    if (!open || data) return;
    let live = true;
    explainCharge(id).then((r) => {
      if (live) setData(r);
    });
    return () => {
      live = false;
    };
  }, [open, id, data]);

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          className="overflow-hidden"
        >
          <div className="grid gap-3 px-5 pb-5 md:grid-cols-2">
            {!data && (
              <>
                <div className="h-40 animate-pulse rounded-xl bg-white/[0.03]" />
                <div className="h-40 animate-pulse rounded-xl bg-white/[0.03]" />
              </>
            )}
            {data && !data.ok && <p className="text-sm text-rose-300">Couldn&apos;t load the breakdown: {data.error}</p>}
            {data?.ok && (
              <>
                <ScoreBars data={data.breakdown} />
                {data.card ? <MerchantSourceCard card={data.card} /> : <div />}
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
