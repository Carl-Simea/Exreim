"use client";

/**
 * A sample receipt with Gemini-style line boxes colored by the policy verdict:
 * green = paid, red = cut (reason on the receipt), amber = held.
 * Self-contained: the only network request is the SVG image. The verdicts are computed
 * right here by the pure policy engine with the default rules.
 *
 *   <ReceiptBoxes sample="dinner" />
 */
import { useMemo } from "react";
import { usd } from "@/lib/format";
import { DEFAULT_RULES } from "@/lib/policy/defaults";
import { evaluate, hits } from "@/lib/policy/engine";
import { getSample, type SampleName } from "@/lib/policy/receipt-sample";
import type { PolicyResult, PolicyRules } from "@/lib/policy/types";
import { chargeLevelCuts, itemVerdicts, type ItemVerdict } from "@/lib/policy/verdicts";

const TONE: Record<ItemVerdict["verdict"], { box: string; chip: string; dot: string }> = {
  approved: { box: "ring-emerald-400/90 bg-emerald-400/[0.10]", chip: "bg-emerald-500 text-emerald-950", dot: "bg-emerald-400" },
  excluded: { box: "ring-rose-500/90 bg-rose-500/[0.12]", chip: "bg-rose-500 text-white", dot: "bg-rose-400" },
  held: { box: "ring-amber-400/90 bg-amber-400/[0.12]", chip: "bg-amber-400 text-amber-950", dot: "bg-amber-300" },
};

/** "wine" for "Barolo 2017 red wine (bottle)": the keyword that got it cut, else the line itself */
function shortName(v: ItemVerdict, rules: PolicyRules): string {
  for (const r of [...rules.exclusions, ...rules.personalItems]) {
    const k = r.keywords.find((kw) => hits(v.label, kw));
    if (k) return k;
  }
  return v.label;
}

export default function ReceiptBoxes({ sample = "dinner", result: given, className = "" }: { sample?: SampleName; result?: PolicyResult; className?: string }) {
  const s = getSample(sample);
  const { receipt, size } = s;

  const result = useMemo(
    () => given ?? evaluate({ amount: receipt.total ?? 0, merchant: receipt.merchant, category: s.category }, receipt.items, DEFAULT_RULES, { hasReceipt: true }),
    [given, receipt, s.category],
  );
  const verdicts = itemVerdicts(receipt.items, result);
  const capCuts = chargeLevelCuts(receipt.items, result);
  const paid = result.status === "flagged" || result.status === "rejected" ? 0 : result.approvedAmount;
  const cut = verdicts.filter((v) => v.verdict === "excluded");
  const counts = { approved: 0, excluded: 0, held: 0 };
  for (const v of verdicts) counts[v.verdict]++;

  return (
    <figure className={`w-full max-w-[420px] rounded-2xl bg-zinc-950 p-3 ring-1 ring-white/[0.06] sm:p-4 ${className}`}>
      <div className="relative w-full overflow-hidden rounded-xl bg-zinc-900 shadow-2xl shadow-black/50" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG route, next/image adds nothing here */}
        <img src={`/policy/receipt/sample.svg?sample=${s.name}`} alt={`${receipt.merchant} receipt`} className="absolute inset-0 h-full w-full object-contain" />
        {verdicts.map((v) => {
          if (!v.box) return null;
          const [y0, x0, y1, x1] = v.box;
          return (
            <div
              key={v.index}
              title={`${v.label}: ${v.reason}`}
              className={`absolute rounded-[4px] ring-2 ${TONE[v.verdict].box}`}
              style={{ top: `${y0 / 10}%`, left: `${x0 / 10}%`, width: `${(x1 - x0) / 10}%`, height: `${(y1 - y0) / 10}%` }}
            />
          );
        })}
        {/* reasons on their own layer so the next line's box never covers them */}
        {verdicts.map((v) => {
          if (!v.box || v.verdict === "approved") return null;
          const [, , y1, x1] = v.box;
          return (
            <span
              key={`chip-${v.index}`}
              className={`pointer-events-none absolute z-10 max-w-[75%] -translate-y-1/2 truncate rounded-full px-1.5 py-px text-[9px] font-semibold leading-tight shadow-lg shadow-black/30 sm:px-2 sm:py-0.5 sm:text-[10px] ${TONE[v.verdict].chip}`}
              style={{ top: `${y1 / 10}%`, right: `${(1000 - x1) / 10 + 1}%` }}
            >
              {v.reason}
            </span>
          );
        })}
      </div>

      <figcaption className="mt-3 space-y-1.5 px-0.5">
        <p className="text-[13px] leading-snug text-zinc-300">
          <span className="font-semibold tabular-nums text-emerald-300">{usd(paid)}</span>
          <span className="tabular-nums text-zinc-500"> of {usd(result.amount)}</span> reimbursed
          {cut.map((v) => (
            <span key={v.index}>
              {" "}
              · <span className="text-rose-300">{shortName(v, DEFAULT_RULES)} cut</span>: {v.reason}
            </span>
          ))}
          {result.status === "flagged" && result.flags[0] && <span className="text-amber-200"> · held: {result.flags[0]}</span>}
        </p>
        {capCuts.length > 0 && (
          <p className="text-[11px] leading-snug text-zinc-500">
            {capCuts.map((c) => `${usd(c.amount)} over: ${c.reason}`).join(" · ")}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
          {(["approved", "excluded", "held"] as const)
            .filter((k) => counts[k] > 0)
            .map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-[2px] ${TONE[k].dot}`} />
                {counts[k]} {k === "approved" ? "paid" : k === "excluded" ? "cut" : "held"}
              </span>
            ))}
        </p>
      </figcaption>
    </figure>
  );
}
