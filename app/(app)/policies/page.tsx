import type { Metadata } from "next";
import Link from "next/link";
import { getActivePolicy } from "@/lib/policy/store";
import DbError from "../_ui/DbError";
import { fmtDateTime, titleCase, usd } from "../_ui/fmt";
import { Card, CardHeader, PageBody, Table, Td, Th } from "../_ui/kit";
import TopBar from "../_ui/TopBar";
import EditPolicy from "./EditPolicy";

export const metadata: Metadata = { title: "Policies" };

const LIMIT = { per_day: "per day", per_transaction: "per transaction", per_night: "per night" } as const;
const ACTION = { allow: "Allowed", flag: "Requires review", reject: "Not reimbursed" } as const;

export default async function Policies() {
  let p;
  try {
    p = await getActivePolicy();
  } catch (e) {
    return (
      <>
        <TopBar title="Policies" search={false} range={false} />
        <DbError message={e instanceof Error ? e.message : String(e)} />
      </>
    );
  }
  const r = p.rules;
  const general: [string, string][] = [
    ["Daily maximum per employee", r.dailyTotal == null ? "No limit" : usd(r.dailyTotal)],
    ["Maximum per trip", r.tripTotal == null ? "No limit" : usd(r.tripTotal)],
    ["Itemized receipt required over", r.receiptRequiredOver == null ? "Not required" : usd(r.receiptRequiredOver)],
    ["Weekend transactions", `${ACTION[r.weekend]}${r.weekendOkOnTrips && r.weekend !== "allow" ? " (allowed on trips)" : ""}`],
    ["Uncategorized transactions", ACTION[r.uncategorized]],
    ["Travel per diem", r.perDiem ? "City per diem replaces meal and lodging limits" : "Off"],
    ["Hotel and flight price check", r.marketCheckPct == null ? "Off" : `Hold if more than ${r.marketCheckPct}% above market rate`],
  ];
  return (
    <>
      <TopBar title="Policies" search={false} range={false} actions={<EditPolicy text={p.text} />} />
      <PageBody>
        <Card>
          <CardHeader title="Spending limits" description={`Active policy · updated ${fmtDateTime(p.updatedAt)}`} />
          <Table>
            <thead>
              <tr>
                <Th>Category</Th>
                <Th align="right">Limit</Th>
                <Th>Applies</Th>
                <Th>Matches</Th>
              </tr>
            </thead>
            <tbody>
              {r.categories.map((c) => (
                <tr key={c.name}>
                  <Td className="font-medium">{titleCase(c.name)}</Td>
                  <Td align="right">{c.limit == null ? "No limit" : usd(c.limit)}</Td>
                  <Td className="text-gray-600">{c.limit == null ? "–" : LIMIT[c.limitType]}</Td>
                  <Td className="max-w-[28rem] truncate text-gray-500">{c.keywords.slice(0, 8).join(", ")}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="General rules" />
            <dl className="divide-y divide-gray-100 px-6">
              {general.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-3 text-sm">
                  <dt className="text-gray-600">{k}</dt>
                  <dd className="tabular text-right font-medium text-gray-900">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card>
            <CardHeader title="Never reimbursed" />
            <ul className="divide-y divide-gray-100 px-6">
              {[...r.exclusions.map((x) => ({ ...x, kind: "Excluded" })), ...r.personalItems.map((x) => ({ ...x, kind: "Removed from receipts" }))].map((x) => (
                <li key={x.kind + x.label} className="py-3 text-sm">
                  <div className="flex justify-between">
                    <span className="font-medium text-gray-900">{titleCase(x.label)}</span>
                    <span className="text-gray-500">{x.kind}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-gray-500">{x.keywords.slice(0, 8).join(", ")}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card>
          <CardHeader title="Policy text" description="The written policy these rules are compiled from." actions={<Link href="/backtest" className="text-[13px] font-medium text-brand hover:underline">Test against past transactions</Link>} />
          <pre className="whitespace-pre-wrap px-6 py-4 font-sans text-sm leading-6 text-gray-700">{p.text}</pre>
        </Card>
      </PageBody>
    </>
  );
}
