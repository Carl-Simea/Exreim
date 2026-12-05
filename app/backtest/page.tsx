import type { Metadata } from "next";
import { geminiConfigured } from "@/lib/policy/gemini";
import { getActivePolicy } from "@/lib/policy/store";
import { archilConfigured } from "@/lib/sponsors/archil";
import { getCachedPerDiemRates, nimbleConfigured } from "@/lib/sponsors/nimble";
import Backtest from "./Backtest";
import { loadBacktestData } from "./data";
import { runView } from "./run";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Backtest · Instant Reimbursement" };

export default async function BacktestPage() {
  const [policy, data, rates] = await Promise.all([getActivePolicy(), loadBacktestData(), getCachedPerDiemRates()]);
  const view = runView(data, policy.rules, rates.rates);
  return (
    <Backtest
      initialText={policy.text}
      initialRules={policy.rules}
      initialWarnings={policy.warnings}
      initialView={view}
      live={{ gemini: geminiConfigured(), archil: archilConfigured(), nimble: nimbleConfigured(), mongo: data.source === "mongodb" }}
    />
  );
}
