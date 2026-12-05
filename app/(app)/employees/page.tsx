import type { Metadata } from "next";
import Link from "next/link";
import { getEmployees, parseRange } from "../_lib/data";
import DbError from "../_ui/DbError";
import { fmtDate, usd } from "../_ui/fmt";
import { Avatar, Card, Empty, PageBody, Table, Td, Th } from "../_ui/kit";
import TopBar from "../_ui/TopBar";

export const metadata: Metadata = { title: "Employees" };

export default async function Employees({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  let rows;
  try {
    rows = await getEmployees(parseRange(sp.range));
  } catch (e) {
    return (
      <>
        <TopBar title="Employees" search={false} />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <TopBar title="Employees" search={false} />
      <PageBody>
        <Card>
          {rows.length === 0 ? (
            <Empty title="No employees" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Office</Th>
                  <Th>Phone</Th>
                  <Th align="right">Transactions</Th>
                  <Th align="right">Open items</Th>
                  <Th align="right">Reimbursed</Th>
                  <Th>Last activity</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="hover:bg-gray-50">
                    <Td>
                      <Link href={`/transactions?employee=${e.id}`} className="flex items-center gap-3 font-medium hover:text-brand">
                        <Avatar name={e.name} />
                        {e.name}
                      </Link>
                    </Td>
                    <Td className="text-gray-600">{e.office}</Td>
                    <Td className="tabular text-gray-600">{e.phone}</Td>
                    <Td align="right">{e.charges}</Td>
                    <Td align="right">{e.pending}</Td>
                    <Td align="right" className="font-medium">
                      {usd(e.reimbursed)}
                    </Td>
                    <Td className="tabular text-gray-600">{e.last ? fmtDate(e.last) : "–"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </PageBody>
    </>
  );
}
