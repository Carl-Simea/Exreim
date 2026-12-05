import type { Metadata } from "next";
import Link from "next/link";
import { getOverview, parseRange } from "./_lib/data";
import DbError from "./_ui/DbError";
import { duration, pct, usd } from "./_ui/fmt";
import { Card, CardHeader, Kpi, PageBody } from "./_ui/kit";
import LineChart from "./_ui/LineChart";
import TopBar, { RANGES } from "./_ui/TopBar";
import TxTable from "./_ui/TxTable";

export const metadata: Metadata = { title: "Overview" };

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const rangeLabel = RANGES.find((r) => r.id === range)!.label.toLowerCase();
  let data;
  try {
    data = await getOverview(range);
  } catch (e) {
    return (
      <>
        <TopBar title="Overview" search={false} />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <TopBar title="Overview" search={false} />
      <PageBody>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi label="Reimbursed this month" value={usd(data.reimbursedMonth)} sub={`${data.reimbursedMonthCount} payouts`} />
          <Kpi label="Pending approval" value={usd(data.pendingApprovalAmount)} sub={`${data.pendingApproval} ${data.pendingApproval === 1 ? "request" : "requests"}`} />
          <Kpi label="Auto-handled" value={pct(data.autoHandledPct)} sub={`No employee input, ${rangeLabel}`} />
          <Kpi
            label="Avg time to reimburse"
            value={data.avgSecondsToReimburse == null ? "–" : duration(data.avgSecondsToReimburse)}
            sub={`Charge to payout, ${rangeLabel}`}
          />
        </div>
        <Card>
          <CardHeader title="Reimbursed per day" description={RANGES.find((r) => r.id === range)!.label} />
          <div className="px-4 py-4">
            <LineChart data={data.series} />
          </div>
        </Card>
        <Card>
          <CardHeader
            title="Recent activity"
            actions={
              <Link href="/transactions" className="text-[13px] font-medium text-brand hover:underline">
                View all
              </Link>
            }
          />
          <TxTable rows={data.recent} compact emptyHint="Transactions appear here as cards are used." />
        </Card>
      </PageBody>
    </>
  );
}
