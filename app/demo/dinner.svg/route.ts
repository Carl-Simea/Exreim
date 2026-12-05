import { dinnerSvg } from "../_lib/dinner";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(dinnerSvg(), { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" } });
}
