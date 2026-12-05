import type { Metadata } from "next";
import { getDashboardData } from "@/lib/dashboard";
import MeView from "./MeView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My reimbursements · Exreim" };

export default async function Me({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  try {
    const d = await getDashboardData({ employeeId: (sp.emp ?? "emp_maya").slice(0, 64), feedLimit: 1 });
    if (!d.employee) throw new Error("Employee not found");
    return <MeView detail={d.employee} />;
  } catch (e) {
    return <p className="p-6 text-sm text-gray-600">{e instanceof Error ? e.message : "Something went wrong"}</p>;
  }
}
