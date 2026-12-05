import type { NextRequest } from "next/server";
import { getSample, isSampleName } from "@/lib/policy/receipt-sample";

export function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("sample");
  const sample = getSample(isSampleName(q) ? q : "cvs");
  return new Response(sample.svg(), {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
