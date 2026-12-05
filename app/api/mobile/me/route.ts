import { getDashboardData } from "@/lib/dashboard";
import { mobileAuthError } from "@/lib/mobile/auth";
import { waitingReceipts } from "@/lib/mobile/expense";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/mobile/me?emp=emp_maya -> everything the phone app shows
export async function GET(req: Request) {
  const denied = mobileAuthError(req);
  if (denied) return denied;
  const emp = (new URL(req.url).searchParams.get("emp") ?? "emp_maya").slice(0, 64);
  try {
    const data = await getDashboardData({ employeeId: emp, feedLimit: 1 });
    if (!data.employee) return Response.json({ error: "unknown employee" }, { status: 404 });
    return Response.json({ employees: data.employees, detail: data.employee, waitingReceipts: await waitingReceipts(emp) });
  } catch (e) {
    console.error("[mobile/me]", e);
    return Response.json({ error: "database unavailable" }, { status: 503 });
  }
}
