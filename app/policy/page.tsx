import type { Metadata } from "next";
import { after } from "next/server";
import { geminiConfigured } from "@/lib/policy/gemini";
import { getActivePolicy } from "@/lib/policy/store";
import { getCachedPerDiemRates, nimbleConfigured, perDiemStale, refreshPerDiemRates } from "@/lib/sponsors/nimble";
import PolicyEditor from "./PolicyEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expense policy · Instant Reimbursement" };

export default async function PolicyPage() {
  const [policy, rates] = await Promise.all([getActivePolicy(), getCachedPerDiemRates()]);
  // never block the page on the network: refresh stale per diem rates after the response
  if (nimbleConfigured() && perDiemStale(rates)) after(() => refreshPerDiemRates().then(() => undefined));

  return (
    <PolicyEditor
      initial={policy}
      perDiem={{ rates: rates.rates, source: rates.source, fetchedAt: rates.fetchedAt, live: nimbleConfigured() }}
      geminiLive={geminiConfigured()}
    />
  );
}
