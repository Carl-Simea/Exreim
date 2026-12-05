import { Suspense } from "react";
import { z } from "zod";
import { getDashboardData, type DashboardData } from "@/lib/dashboard";
import Dashboard, { type Tab } from "./components/Dashboard";

export const dynamic = "force-dynamic";

const Params = z.object({
  tab: z.enum(["feed", "approvals", "employee"]).catch("feed"),
  emp: z.string().max(64).optional().catch(undefined),
});

function Setup({ message }: { message: string }) {
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="text-xl font-semibold text-zinc-100">Can&apos;t reach the database</h1>
      <p className="mt-2 text-sm text-zinc-500">{message}</p>
      <ol className="mt-6 list-decimal space-y-1.5 pl-5 text-sm text-zinc-300">
        <li>Set MONGODB_URI (see .env.example / README)</li>
        <li>npm run seed</li>
        <li>Reload this page</li>
      </ol>
    </main>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const p = Params.parse(await searchParams);
  const tab: Tab = p.tab;
  let data: DashboardData;
  try {
    data = await getDashboardData({ employeeId: tab === "employee" ? (p.emp ?? "emp_maya") : undefined });
  } catch (e) {
    return <Setup message={e instanceof Error ? e.message : String(e)} />;
  }
  return (
    <Suspense>
      <Dashboard data={data} tab={tab} />
    </Suspense>
  );
}
