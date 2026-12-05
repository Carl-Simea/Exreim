import type { Metadata } from "next";
import { getReimbursements, parseRange } from "../_lib/data";
import DbError from "../_ui/DbError";
import { Pagination } from "../_ui/Filters";
import { fmtDate, usd } from "../_ui/fmt";
import { Badge, Card, CardHeader, Empty, PageBody, Table, Td, Th } from "../_ui/kit";
import TopBar from "../_ui/TopBar";

export const metadata: Metadata = { title: "Reimbursements" };
const PAGE = 25;

export default async function Reimbursements({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const page = Math.max(1, Number(sp.page) || 1);
  let data;
  try {
    data = await getReimbursements({ range, q: sp.q?.slice(0, 80), page, pageSize: PAGE });
  } catch (e) {
    return (
      <>
        <TopBar title="Reimbursements" />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <TopBar title="Reimbursements" />
      <PageBody>
        <Card>
          <CardHeader title="Payouts" description={`${data.total} payouts · ${usd(data.sum)} total`} />
          {data.rows.length === 0 ? (
            <Empty title="No reimbursements" description="Payouts appear here once a transaction is approved and paid." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Paid</Th>
                  <Th>Employee</Th>
                  <Th>Merchant</Th>
                  <Th align="right">Charged</Th>
                  <Th align="right">Reimbursed</Th>
                  <Th>Method</Th>
                  <Th>Reference</Th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50">
                    <Td className="tabular whitespace-nowrap text-gray-600">{fmtDate(r.paidAt ?? r.date)}</Td>
                    <Td>{r.employee}</Td>
                    <Td className="font-medium">{r.merchant}</Td>
                    <Td align="right" className="text-gray-600">
                      {usd(r.amount)}
                    </Td>
                    <Td align="right" className="font-medium">
                      {usd(r.amountPaid ?? r.amount)}
                    </Td>
                    <Td>
                      <Badge tone="gray">{r.rail === "usdc" ? "USDC" : r.rail === "stripe" ? "Stripe" : "ACH (test)"}</Badge>
                    </Td>
                    <Td className="max-w-[10rem] truncate font-mono text-xs text-gray-500">{r.reference ?? "–"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <div className="border-t border-gray-200">
            <Pagination page={page} pageSize={PAGE} total={data.total} />
          </div>
        </Card>
      </PageBody>
    </>
  );
}
