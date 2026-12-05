import type { Metadata } from "next";
import { getTransactions, parseRange, STATUS_FILTERS, type StatusFilter } from "../_lib/data";
import DbError from "../_ui/DbError";
import { FilterTabs, Pagination } from "../_ui/Filters";
import { Card, PageBody } from "../_ui/kit";
import TopBar from "../_ui/TopBar";
import TxTable from "../_ui/TxTable";

export const metadata: Metadata = { title: "Transactions" };
const PAGE = 25;

export default async function Transactions({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const status = (STATUS_FILTERS as readonly string[]).includes(sp.status ?? "") ? (sp.status as StatusFilter) : "all";
  const page = Math.max(1, Number(sp.page) || 1);
  let data;
  try {
    data = await getTransactions({ range, q: sp.q?.slice(0, 80), status, employee: sp.employee, page, pageSize: PAGE });
  } catch (e) {
    return (
      <>
        <TopBar title="Transactions" />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <TopBar title="Transactions" />
      <PageBody>
        <FilterTabs
          name="status"
          options={[
            { id: "all", label: "All" },
            { id: "paid", label: "Reimbursed" },
            { id: "unsure", label: "Needs review" },
            { id: "needs_approval", label: "Pending approval" },
            { id: "personal", label: "Personal" },
            { id: "rejected", label: "Rejected" },
          ]}
        />
        <Card>
          <TxTable rows={data.rows} />
          <div className="border-t border-gray-200">
            <Pagination page={page} pageSize={PAGE} total={data.total} />
          </div>
        </Card>
      </PageBody>
    </>
  );
}
