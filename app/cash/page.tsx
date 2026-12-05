import type { Metadata, Viewport } from "next";
import { collections } from "@/lib/db";
import CashReceipt from "./CashReceipt";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cash receipt · Exreim" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#000000" };

export default async function CashPage({ searchParams }: { searchParams: Promise<{ emp?: string }> }) {
  const c = await collections();
  const all = await c.employees.find({}, { projection: { _id: 0, id: 1, name: 1 } }).sort({ name: 1 }).toArray();
  // seeded people only: demo guests from the stores would crowd the picker
  const employees = all.filter((e) => !e.id.startsWith("emp_demo_")).map((e) => ({ id: e.id, name: e.name }));
  const want = (await searchParams).emp;
  const initial = employees.find((e) => e.id === want)?.id ?? employees.find((e) => e.id === "emp_maya")?.id ?? employees[0]?.id ?? "";
  return <CashReceipt employees={employees} initialEmployee={initial} />;
}
