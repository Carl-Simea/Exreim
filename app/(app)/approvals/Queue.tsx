"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { approveCharge, rejectCharge } from "../../actions";
import type { Row } from "../_lib/data";
import { fmtDate, usd } from "../_ui/fmt";
import { Button, Empty, Table, Td, Th } from "../_ui/kit";

export default function Queue({ rows }: { rows: (Row & { holdReason: string | null })[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const act = (id: string, fn: typeof approveCharge) =>
    start(async () => {
      setBusy(id);
      setErr(null);
      const r = await fn(id);
      if (!r.ok) setErr(r.error ?? "Action failed");
      setBusy(null);
      router.refresh();
    });
  if (!rows.length) return <Empty title="No pending approvals" description="Requests over the auto-approval limit show up here." />;
  return (
    <>
      {err && <p className="px-6 pt-4 text-sm text-red-700">{err}</p>}
      <Table>
        <thead>
          <tr>
            <Th>Date</Th>
            <Th>Employee</Th>
            <Th>Merchant</Th>
            <Th>Reason held</Th>
            <Th align="right">Amount</Th>
            <Th align="right"> </Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <Td className="tabular whitespace-nowrap text-gray-600">{fmtDate(r.date)}</Td>
              <Td>{r.employee}</Td>
              <Td className="font-medium">{r.merchant}</Td>
              <Td className="max-w-[22rem] truncate text-gray-600">{r.holdReason ?? r.reason ?? "Over approval limit"}</Td>
              <Td align="right" className="font-medium">
                {usd(r.amount)}
              </Td>
              <Td align="right">
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="danger" disabled={busy === r.id} onClick={() => act(r.id, rejectCharge)}>
                    Reject
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy === r.id} onClick={() => act(r.id, approveCharge)}>
                    Approve
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}
