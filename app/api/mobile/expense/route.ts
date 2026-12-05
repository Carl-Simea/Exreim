import { mobileAuthError } from "@/lib/mobile/auth";
import { ExpenseInput, submitExpense } from "@/lib/mobile/expense";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = mobileAuthError(req);
  if (denied) return denied;
  const body = ExpenseInput.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "invalid body", issues: body.error.issues }, { status: 400 });
  try {
    const r = await submitExpense(body.data);
    return r.ok ? Response.json(r) : Response.json({ error: r.error }, { status: r.code });
  } catch (e) {
    console.error("[mobile/expense]", e);
    return Response.json({ error: "could not submit" }, { status: 503 });
  }
}
