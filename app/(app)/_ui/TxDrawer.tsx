"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { approveCharge, rejectCharge } from "../../actions";
import { loadTrail, type Trail } from "../_lib/trail";
import { fmtDateTime, titleCase, usd } from "./fmt";
import { Badge, Button, Skeleton, StatusBadge } from "./kit";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-gray-200 px-6 py-5">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="tabular text-right text-gray-900">{children}</dd>
    </div>
  );
}

const TIER_LABEL = { work: "Business", unsure: "Unclear", personal: "Personal" } as const;

function Body({ t, onDone }: { t: Trail; onDone: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const d = t.decision;
  const l = t.ledger;
  const p = l?.policy ?? null;
  const status = d?.paidAt ? "paid" : t.tx.status;

  const act = (fn: typeof approveCharge) =>
    start(async () => {
      setErr(null);
      const r = await fn(t.tx.id);
      if (!r.ok) setErr(r.error ?? "Action failed");
      else {
        router.refresh();
        onDone();
      }
    });

  type Ev = { at: string; text: string; by?: string };
  const events: Ev[] = [
    { at: t.tx.timestamp, text: `Card charge ${usd(t.tx.amount)} at ${d?.private ? "a private merchant" : t.tx.merchant}` },
    ...(d ? [{ at: d.createdAt, text: `Classified as ${TIER_LABEL[d.tier].toLowerCase()}${d.score != null ? ` (score ${Math.round(d.score * 100)})` : ""}`, by: "System" }] : []),
    ...t.texts.map((m) => ({ at: m.createdAt, text: `Text to employee: “${m.body}”`, by: "SMS" })),
    ...(t.feedback ? [{ at: t.feedback.createdAt, text: `Employee answered ${t.feedback.answer === "work" ? "business" : "personal"}`, by: t.feedback.channel === "web" ? "Web" : "SMS" }] : []),
    ...(l?.history ?? []).map((h) => ({ at: h.at, text: `${titleCase(h.status)}: ${h.note}`, by: h.by })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));

  return (
    <>
      <div className="px-6 pb-5 pt-2">
        <p className="text-sm text-gray-500">{t.employee?.name ?? t.tx.employeeId}</p>
        <p className="mt-1 text-lg font-semibold text-gray-900">{d?.private ? "Private transaction" : t.tx.merchant}</p>
        <div className="mt-3 flex items-center justify-between">
          <span className="tabular text-2xl font-semibold tracking-tight text-gray-900">{usd(t.tx.amount)}</span>
          <StatusBadge status={status} />
        </div>
        <dl className="mt-4">
          <Field label="Date">{fmtDateTime(t.tx.timestamp)}</Field>
          {!d?.private && <Field label="Category">{titleCase(t.tx.category)}</Field>}
          <Field label="Transaction ID">
            <span className="font-mono text-xs">{t.tx.id}</span>
          </Field>
        </dl>
        {t.tx.status === "needs_approval" && (
          <div className="mt-4 flex gap-2">
            <Button variant="primary" disabled={pending} onClick={() => act(approveCharge)}>
              Approve
            </Button>
            <Button variant="danger" disabled={pending} onClick={() => act(rejectCharge)}>
              Reject
            </Button>
          </div>
        )}
        {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      </div>

      <Section title="Classification">
        {d ? (
          <>
            <div className="flex items-center gap-2">
              <Badge tone={d.tier === "work" ? "green" : d.tier === "unsure" ? "amber" : "gray"}>{TIER_LABEL[d.tier]}</Badge>
              {d.score != null && <span className="tabular text-sm text-gray-500">Score {Math.round(d.score * 100)} / 100</span>}
            </div>
            {!d.private && <p className="mt-3 text-sm text-gray-700">{d.reason}</p>}
            {d.private && <p className="mt-3 text-sm text-gray-500">Details are sealed for employee privacy. Only amount and date are stored.</p>}
          </>
        ) : (
          <p className="text-sm text-gray-500">Not classified yet.</p>
        )}
        {t.breakdown && (
          <table className="mt-4 w-full text-sm">
            <tbody>
              {t.breakdown.bars
                .filter((b) => b.applicable)
                .map((b) => (
                  <tr key={b.key} className="border-t border-gray-100">
                    <td className="py-2 pr-3 text-gray-700">
                      {b.label}
                      {b.note && <span className="block text-xs text-gray-500">{b.note}</span>}
                    </td>
                    <td className="w-28 py-2">
                      <div className="h-1.5 rounded-full bg-gray-100">
                        <div className="h-1.5 rounded-full bg-brand" style={{ width: `${Math.round(b.value * 100)}%` }} />
                      </div>
                    </td>
                    <td className="tabular w-12 py-2 text-right text-gray-500">+{Math.round(b.contribution * 100)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
        {t.merchant && (
          <p className="mt-3 text-xs text-gray-500">
            Merchant: {t.merchant.summary}. {t.merchant.how}.
          </p>
        )}
      </Section>

      <Section title="Policy check">
        {p ? (
          <dl>
            <Field label="Result">{p.status ? titleCase(p.status) : p.approvedAmount > 0 ? "Approved" : "Rejected"}</Field>
            <Field label="Requested">{usd(p.requestedAmount)}</Field>
            <Field label="Approved">{usd(p.approvedAmount)}</Field>
            {p.category && <Field label="Policy category">{titleCase(p.category)}</Field>}
            <Field label="Receipt">{p.receipt ? "Itemized" : "Not required"}</Field>
            {p.excluded.map((x, i) => (
              <Field key={i} label={`Excluded: ${x.item}`}>
                {x.amount != null ? `−${usd(x.amount)}` : ""} <span className="text-gray-500">{x.reason}</span>
              </Field>
            ))}
            {p.flags?.length ? <Field label="Flags">{p.flags.join(", ")}</Field> : null}
            <p className="mt-2 text-sm text-gray-600">{p.message}</p>
          </dl>
        ) : (
          <p className="text-sm text-gray-500">{d?.tier === "personal" ? "Not checked: personal transaction." : "No policy check recorded."}</p>
        )}
      </Section>

      <Section title="Line items">
        {t.items.length ? (
          <table className="w-full text-sm">
            <tbody>
              {t.items.map((it, i) => (
                <tr key={i} className="border-t border-gray-100 first:border-0">
                  <td className="py-2 text-gray-700">
                    {it.name}
                    {it.quantity && it.quantity > 1 ? <span className="text-gray-500"> × {it.quantity}</span> : null}
                  </td>
                  <td className="tabular py-2 text-right">{usd(it.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-gray-500">No itemized receipt on file.</p>
        )}
      </Section>

      <Section title="Payout">
        {l ? (
          <dl>
            <Field label="Status">{titleCase(l.status)}</Field>
            <Field label="Amount">{usd(l.amount)}</Field>
            <Field label="Method">{l.rail === "usdc" ? "USDC (Base)" : l.rail === "stripe" ? "Stripe" : l.rail === "mock" ? "Test" : "–"}</Field>
            {(l.stripeId || l.txHash) && (
              <Field label="Reference">
                <span className="font-mono text-xs">{l.stripeId ?? l.txHash}</span>
              </Field>
            )}
            {l.paidAt && <Field label="Paid">{fmtDateTime(l.paidAt)}</Field>}
            {l.decidedBy && <Field label="Approved by">{l.decidedBy}</Field>}
            {l.rebill && (
              <Field label="Client rebill">
                {l.rebill.invoiceNumber} · {l.rebill.clientName} · {usd(l.rebill.amount)}
              </Field>
            )}
          </dl>
        ) : d?.paidAt ? (
          <dl>
            <Field label="Status">Paid</Field>
            <Field label="Amount">{usd(d.amountPaid ?? t.tx.amount)}</Field>
            <Field label="Paid">{fmtDateTime(d.paidAt)}</Field>
          </dl>
        ) : (
          <p className="text-sm text-gray-500">No payout.</p>
        )}
      </Section>

      <Section title="Audit log">
        <ol className="space-y-3">
          {events.map((e, i) => (
            <li key={i} className="grid grid-cols-[7.5rem_1fr] gap-3 text-sm">
              <span className="tabular text-xs leading-5 text-gray-500">{fmtDateTime(e.at)}</span>
              <span className="text-gray-700">
                {e.text}
                {e.by && <span className="text-gray-400"> · {e.by}</span>}
              </span>
            </li>
          ))}
        </ol>
      </Section>
    </>
  );
}

export default function TxDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [state, setState] = useState<{ id: string; trail?: Trail; error?: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    let live = true;
    setState({ id });
    loadTrail(id).then((r) => live && setState(r.ok ? { id, trail: r.trail } : { id, error: r.error }));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      live = false;
      window.removeEventListener("keydown", esc);
    };
  }, [id, onClose]);

  if (!id) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Transaction details">
      <div className="absolute inset-0 bg-gray-900/20" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-[520px] flex-col border-l border-gray-200 bg-white shadow-xl">
        <div className="flex h-14 shrink-0 items-center justify-between px-6">
          <h2 className="text-sm font-semibold text-gray-900">Transaction details</h2>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-gray-500 hover:bg-gray-100" aria-label="Close">
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {state?.trail ? (
            <Body t={state.trail} onDone={onClose} />
          ) : state?.error ? (
            <p className="px-6 py-4 text-sm text-red-700">{state.error}</p>
          ) : (
            <div className="space-y-4 px-6 py-4">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-8 w-40" />
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
