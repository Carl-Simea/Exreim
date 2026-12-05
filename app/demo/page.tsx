import type { Metadata } from "next";
import { getDashboardData, type DashboardData } from "@/lib/dashboard";
import DemoScreen from "./DemoScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Live demo · Instant Reimbursement",
  description: "Scan, buy, text Y, get paid back. Live.",
};

export default async function DemoPage() {
  let data: DashboardData | null = null;
  let error: string | null = null;
  try {
    data = await getDashboardData({ feedLimit: 60 });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return <DemoScreen data={data} error={error} appUrl={process.env.NEXT_PUBLIC_APP_URL ?? null} />;
}
