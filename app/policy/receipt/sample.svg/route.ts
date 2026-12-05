import { sampleReceiptSvg } from "@/lib/policy/receipt-sample";

export const dynamic = "force-static";

export function GET() {
  return new Response(sampleReceiptSvg(), {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
