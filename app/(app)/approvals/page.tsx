import type { Metadata } from "next";
import { getApprovalQueue } from "../_lib/data";
import DbError from "../_ui/DbError";
import { usd } from "../_ui/fmt";
import { Card, CardHeader, PageBody } from "../_ui/kit";
import TopBar from "../_ui/TopBar";
import Queue from "./Queue";

export const metadata: Metadata = { title: "Approvals" };

export default async function Approvals() {
  let rows;
  try {
    rows = await getApprovalQueue();
  } catch (e) {
    return (
      <>
        <TopBar title="Approvals" search={false} range={false} />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  return (
    <>
      <TopBar title="Approvals" search={false} range={false} />
      <PageBody>
        <Card>
          <CardHeader title="Queue" description={`${rows.length} pending · ${usd(rows.reduce((s, r) => s + r.amount, 0))}`} />
          <Queue rows={rows} />
        </Card>
      </PageBody>
    </>
  );
}
