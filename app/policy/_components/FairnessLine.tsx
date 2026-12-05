import { PoweredBy } from "@/app/components/ui";
import { usd } from "@/lib/format";
import type { Fairness } from "@/lib/policy/types";

/** "Paid $312.00/night · market $289.00 · within policy", with a paid-vs-market bar. */
export function FairnessLine({ f, limitPct }: { f: Fairness; limitPct: number | null }) {
  const unit = f.kind === "hotel" ? "/night" : "";
  const high = f.verdict === "high";
  const max = Math.max(f.paidPerUnit, f.marketPerUnit) * 1.08;
  const sign = f.pct > 0 ? "+" : "";
  return (
    <div className={`rounded-xl p-3 ring-1 ring-inset ${high ? "bg-amber-400/[0.05] ring-amber-300/20" : "bg-emerald-400/[0.04] ring-emerald-300/15"}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] uppercase tracking-wider text-zinc-500">Market check · {f.label}</p>
        <PoweredBy by="Nimble" mock={f.source === "estimate"} />
      </div>
      <p className="mt-1.5 text-[13px] text-zinc-200">
        Paid <span className="tabular-nums text-zinc-50">{usd(f.paidPerUnit)}{unit}</span>, market <span className="tabular-nums text-zinc-50">{usd(f.marketPerUnit)}{unit}</span>
        <span className={high ? "text-amber-200" : "text-emerald-300"}>
          {" "}
          · {sign}
          {f.pct}% · {high ? `over the ${limitPct ?? 0}% limit, held for review` : "within policy"}
        </span>
      </p>
      <div className="mt-2.5 space-y-1">
        <Bar label="Paid" value={f.paidPerUnit} max={max} cls={high ? "bg-amber-300/80" : "bg-emerald-400/80"} />
        <Bar label="Market" value={f.marketPerUnit} max={max} cls="bg-zinc-500/70" />
      </div>
      {f.source === "estimate" && <p className="mt-2 text-[11px] text-zinc-500">Estimated market rate (no live Nimble pull for this date yet).</p>}
    </div>
  );
}

function Bar({ label, value, max, cls }: { label: string; value: number; max: number; cls: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-zinc-500">
      <span className="w-11 shrink-0">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.04]">
        <div className={`h-full rounded-full ${cls}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </div>
    </div>
  );
}
