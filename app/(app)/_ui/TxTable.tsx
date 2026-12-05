"use client";

import { useCallback, useState } from "react";
import type { Row } from "../_lib/data";
import { fmtDate, titleCase, usd } from "./fmt";
import { Empty, StatusBadge, Table, Td, Th } from "./kit";
import TxDrawer from "./TxDrawer";

const decisionLabel = (r: Row) => {
  if (!r.tier) return "Processing";
  const t = r.tier === "work" ? "Business" : r.tier === "unsure" ? "Unclear" : "Personal";
  return r.score == null ? t : `${t} · ${Math.round(r.score * 100)}`;
};

/** Transactions table; a row click opens the detail drawer. */
export default function TxTable({ rows, compact = false, emptyHint }: { rows: Row[]; compact?: boolean; emptyHint?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (!rows.length) return <Empty title="No transactions" description={emptyHint ?? "Try a different date range or search."} />;
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Date</Th>
            <Th>Employee</Th>
            <Th>Merchant</Th>
            {!compact && <Th>Category</Th>}
            <Th align="right">Amount</Th>
            <Th>Status</Th>
            {!compact && <Th>Decision</Th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => setOpen(r.id)} className="cursor-pointer transition-colors hover:bg-gray-50">
              <Td className="tabular whitespace-nowrap text-gray-600">{fmtDate(r.date)}</Td>
              <Td className="whitespace-nowrap">{r.employee}</Td>
              <Td className="max-w-[16rem] truncate font-medium">{r.private ? <span className="text-gray-400">Private</span> : r.merchant}</Td>
              {!compact && <Td className="whitespace-nowrap text-gray-600">{r.private ? "–" : titleCase(r.category)}</Td>}
              <Td align="right" className="font-medium">
                {usd(r.amount)}
              </Td>
              <Td>
                <StatusBadge status={r.paidAt ? "paid" : r.status} />
              </Td>
              {!compact && <Td className="tabular whitespace-nowrap text-gray-600">{decisionLabel(r)}</Td>}
            </tr>
          ))}
        </tbody>
      </Table>
      <TxDrawer id={open} onClose={close} />
    </>
  );
}
