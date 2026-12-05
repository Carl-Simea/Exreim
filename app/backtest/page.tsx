import type { Metadata } from "next";
import { geminiConfigured } from "@/lib/policy/gemini";
import { getActivePolicy } from "@/lib/policy/store";
import { archilConfigured } from "@/lib/sponsors/archil";
import { getCachedMarketPrices, getCachedPerDiemRates, nimbleConfigured } from "@/lib/sponsors/nimble";
import Backtest from "./Backtest";
import { loadBacktestData } from "./data";
import { runView } from "./run";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Backtest" };

export default async function BacktestPage() {
  const [policy, data, rates, prices] = await Promise.all([getActivePolicy(), loadBacktestData(), getCachedPerDiemRates(), getCachedMarketPrices()]);
  const view = runView(data, policy.rules, rates.rates, prices);
  return (
    <div className="min-h-screen bg-[#08090a] text-zinc-200">
    <Backtest
      initialText={policy.text}
      initialRules={policy.rules}
      initialWarnings={policy.warnings}
      initialView={view}
      live={{ gemini: geminiConfigured(), archil: archilConfigured(), nimble: nimbleConfigured(), mongo: data.source === "mongodb" }}
    />
    </div>
  );
}
