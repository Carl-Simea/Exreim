import { z } from "zod";
import { mobileAuthError } from "@/lib/mobile/auth";
import { scanReceipt } from "@/lib/mobile/expense";
import { rateLimit } from "@/lib/notify/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

const Body = z.object({ employeeId: z.string().min(1).max(64), image: z.string().min(100).max(8_000_000) });

export async function POST(req: Request) {
  const denied = mobileAuthError(req);
  if (denied) return denied;
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid body" }, { status: 400 });
  try {
    if (!(await rateLimit(`scan:${body.data.employeeId}`, 20, 60_000)).ok) return Response.json({ error: "rate limited" }, { status: 429 });
    const r = await scanReceipt(body.data.employeeId, Buffer.from(body.data.image, "base64"), "image/jpeg");
    return r.ok ? Response.json(r) : Response.json({ error: r.error }, { status: 422 });
  } catch (e) {
    console.error("[mobile/scan]", e);
    return Response.json({ error: "scan failed" }, { status: 503 });
  }
}
