import { z } from "zod";
import { answerQuestion } from "@/app/actions";
import { mobileAuthError } from "@/lib/mobile/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ transactionId: z.string().min(1).max(100), answer: z.enum(["work", "personal"]) });

export async function POST(req: Request) {
  const denied = mobileAuthError(req);
  if (denied) return denied;
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid body" }, { status: 400 });
  const r = await answerQuestion(body.data.transactionId, body.data.answer);
  return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: 400 });
}
