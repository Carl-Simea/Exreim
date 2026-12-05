import type { Metadata } from "next";
import Link from "next/link";
import LatencyPanel from "@/app/components/LatencyPanel";
import MoneyFlowPanel from "@/app/components/MoneyFlowPanel";
import { moneyFlow, type MoneyFlow } from "@/lib/payout/rebill";
import { latencyReport, type LatencyReport } from "@/lib/payout/timing";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Client rebills" };

export default async function RebillsPage() {
  // server render with real numbers so the page paints instantly; the panel keeps it live
  const [initial, latency] = await Promise.all([
    moneyFlow().catch((): MoneyFlow | null => null), // db down: panels show a retry state instead of crashing
    latencyReport(8).catch((): LatencyReport | null => null),
  ]);
  return (
    <div className="min-h-screen bg-[#08090a] text-zinc-200"><main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <Link href="/" className="text-sm text-zinc-500 transition hover:text-zinc-300">
        ← Dashboard
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-zinc-100">Client rebills</h1>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-400">
        When a reimbursed charge belongs to a client, we invoice them for it right away. Excluded items like alcohol are
        never passed on.
      </p>
      <div className="mt-8 space-y-6">
        <MoneyFlowPanel initial={initial} />
        <LatencyPanel initial={latency} />
      </div>
    </main></div>
  );
}
