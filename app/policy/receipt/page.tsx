import type { Metadata } from "next";
import { geminiConfigured } from "@/lib/policy/gemini";
import { SAMPLE_RECEIPT_SIZE } from "@/lib/policy/receipt-sample";
import { archilConfigured } from "@/lib/sponsors/archil";
import { scanSample } from "./actions";
import ReceiptLab from "./ReceiptLab";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Receipt vision · Instant Reimbursement" };

export default async function ReceiptPage() {
  const initial = await scanSample();
  return <ReceiptLab initial={initial} sampleSize={SAMPLE_RECEIPT_SIZE} live={{ gemini: geminiConfigured(), archil: archilConfigured() }} />;
}
