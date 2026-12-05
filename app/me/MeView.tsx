"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { EmployeeDetail, FeedItem } from "@/lib/dashboard";
import { usd } from "@/lib/format";
import { answerQuestion } from "../actions";
import LiveRefresh from "../(app)/_ui/LiveRefresh";
import { Button, Card, Empty, StatusBadge } from "../(app)/_ui/kit";
import { fmtDate } from "../(app)/_ui/fmt";

function Question({ q }: { q: FeedItem }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const answer = (a: "work" | "personal") =>
    start(async () => {
      const r = await answerQuestion(q.id, a);
      if (!r.ok) setErr(r.error);
      router.refresh();
    });
  return (
    <li className="px-4 py-4">
      <div className="flex justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-gray-900">{q.merchant}</p>
          <p className="tabular text-[13px] text-gray-500">{fmtDate(q.timestamp)}</p>
        </div>
        <p className="tabular text-sm font-semibold text-gray-900">{usd(q.amount)}</p>
      </div>
      <p className="mt-2 text-sm text-gray-600">Was this a business expense?</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={pending} onClick={() => answer("personal")}>
          No, personal
        </Button>
        <Button variant="primary" disabled={pending} onClick={() => answer("work")}>
          Yes, business
        </Button>
      </div>
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </li>
  );
}

export default function MeView({ detail }: { detail: EmployeeDetail }) {
  const questions = detail.pending.filter((p) => p.status === "unsure");
  const charges = detail.charges.filter((c) => c.tier !== "personal");
  return (
    <div className="min-h-[100dvh] bg-gray-50">
      <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-gray-200 bg-white px-4">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded bg-brand text-[11px] font-bold text-white">E</span>
          <span className="text-[15px] font-semibold text-gray-900">Exreim</span>
        </div>
        <span className="text-[13px] text-gray-500">{detail.employee.name}</span>
      </header>
      <main className="mx-auto max-w-md space-y-4 px-4 py-4">
        <Card className="px-4 py-4">
          <p className="text-[13px] font-medium text-gray-500">Reimbursed to you</p>
          <p className="tabular mt-1 text-2xl font-semibold text-gray-900">{usd(detail.paidTotal)}</p>
          <p className="tabular text-[13px] text-gray-500">{usd(detail.paidToday)} today</p>
        </Card>
        {questions.length > 0 && (
          <Card>
            <div className="border-b border-gray-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-gray-900">Needs your answer</h2>
            </div>
            <ul className="divide-y divide-gray-100">
              {questions.map((q) => (
                <Question key={q.id} q={q} />
              ))}
            </ul>
          </Card>
        )}
        <Card>
          <div className="border-b border-gray-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900">Business expenses</h2>
          </div>
          {charges.length === 0 ? (
            <Empty title="Nothing yet" description="Business purchases on your card show up here." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {charges.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">{c.merchant}</p>
                    <p className="tabular text-[13px] text-gray-500">{fmtDate(c.timestamp)}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="tabular text-sm font-medium text-gray-900">{usd(c.amountPaid ?? c.amount)}</span>
                    <StatusBadge status={c.paidAt ? "paid" : c.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
      <LiveRefresh />
    </div>
  );
}
