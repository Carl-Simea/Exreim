import type { Metadata } from "next";
import { geminiConfigured } from "@/lib/policy/gemini";
import { SAMPLE_NAMES, getSample, isSampleName } from "@/lib/policy/receipt-sample";
import { archilConfigured } from "@/lib/sponsors/archil";
import { scanSample } from "./actions";
import ReceiptLab from "./ReceiptLab";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Receipt vision · Exreim" };

export default async function ReceiptPage({ searchParams }: { searchParams: Promise<{ sample?: string | string[] }> }) {
  const q = (await searchParams).sample;
  const name = isSampleName(q) ? q : "cvs";
  const initial = await scanSample(name);
  const samples = SAMPLE_NAMES.map((n) => {
    const s = getSample(n);
    return { name: s.name, label: s.label, size: s.size };
  });
  return <ReceiptLab initial={initial} samples={samples} live={{ gemini: geminiConfigured(), archil: archilConfigured() }} />;
}
