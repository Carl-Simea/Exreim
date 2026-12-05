import type { Metadata } from "next";
import { getActivePolicy } from "@/lib/policy/store";
import PolicyEditor from "./PolicyEditor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expense policy" };

export default async function PolicyPage() {
  const policy = await getActivePolicy();
  return <PolicyEditor initial={policy} />;
}
