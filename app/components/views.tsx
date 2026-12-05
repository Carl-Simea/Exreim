"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useState, useTransition } from "react";
import type { ApprovalItem, EmployeeDetail, EmployeeSummary, FeedItem } from "@/lib/dashboard";
import { clockTime, usd } from "@/lib/format";
import { answerQuestion, approveCharge, openPrivateCharge, rejectCharge, type OpenedPrivate } from "../actions";
import { ChargeDetail } from "./ChargeDetail";
import { Card, Empty, PoweredBy, StatusText, TierTag, TimeAgo, Ticker } from "./ui";

const rowMotion = {
  layout: true,
  initial: { opacity: 0, y: -16, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, height: 0 },
  transition: { type: "spring", stiffness: 380, damping: 34 },
} as const;

function Signals({ signals }: { signals: string[] }) {
  if (!signals.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {signals.map((s) => (
        <span key={s} className="rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[11px] text-zinc-400">
          {s}
        </span>
      ))}
    </div>
  );
}

function ChargeRow({ r, showName = true }: { r: FeedItem; showName?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 px-5 py-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_8rem]">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <TierTag tier={r.tier} />
          {r.private ? (
            <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-medium text-zinc-400">
              <LockIcon className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <span className="truncate">Private charge</span>
            </span>
          ) : (
            <span className="truncate text-[15px] font-medium text-zinc-100">{r.merchant}</span>
          )}
        </div>
        <div className="mt-1 truncate text-xs text-zinc-500">
          {showName && <>{r.employeeName} · </>}
          {r.private ? "sealed by Oasis" : r.category.replace(/_/g, " ")} · {clockTime(r.timestamp)}
        </div>
      </div>
      <div className="order-3 col-span-2 min-w-0 md:order-none md:col-span-1">
        {r.private ? (
          <p className="text-sm leading-relaxed text-zinc-500">Personal. Where and what stay sealed to {showName ? r.employeeName.split(" ")[0] : "the employee"}; the company only sees the amount.</p>
        ) : r.reason ? (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm leading-relaxed text-zinc-300">
            {r.reason}
          </motion.p>
        ) : (
          <p className="text-sm text-zinc-600">Waiting on the agent…</p>
        )}
        <Signals signals={r.signals} />
      </div>
      <div className="text-right">
        <div className="text-[15px] font-medium tabular-nums text-zinc-100">{usd(r.amount)}</div>
        <div className="mt-0.5 flex flex-col items-end gap-0.5">
          <StatusText status={r.paidAt ? "paid" : r.status} />
          {r.paidAt && r.amountPaid != null && r.amountPaid < r.amount && (
            <span className="text-[11px] tabular-nums text-zinc-500">{usd(r.amountPaid)} per policy</span>
          )}
          <TimeAgo iso={r.paidAt ?? r.decidedAt ?? r.timestamp} className="text-[11px] text-zinc-600" />
        </div>
      </div>
    </div>
  );
}

export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <rect x="3" y="7" width="10" height="7" rx="1.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Employee's own view of a sealed charge: locked by default, they can open it, the company can't. */
function PrivateRow({ r }: { r: FeedItem }) {
  const [opened, setOpened] = useState<OpenedPrivate | null>(null);
  const [pending, start] = useTransition();
  const show = () => start(async () => setOpened(await openPrivateCharge(r.id)));
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 px-5 py-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <TierTag tier="personal" />
          <AnimatePresence mode="wait" initial={false}>
            {opened?.ok ? (
              <motion.span key="open" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="truncate text-[15px] font-medium text-zinc-100">
                {opened.merchant}
              </motion.span>
            ) : (
              <motion.span key="locked" exit={{ opacity: 0, y: -4 }} className="flex items-center gap-1.5 text-[15px] font-medium text-zinc-400">
                <LockIcon className="h-3.5 w-3.5 text-zinc-500" />
                Private charge
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <span className="inline-flex items-center gap-1 rounded-md border border-violet-400/20 bg-violet-400/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-violet-200">
            <LockIcon className="h-3 w-3" /> Private, never shared
          </span>
          <span>{clockTime(r.timestamp)}</span>
          {!opened?.ok && (
            <button onClick={show} disabled={pending} className="text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline disabled:opacity-50">
              {pending ? "Unsealing…" : "Only you can see this. Show"}
            </button>
          )}
        </div>
        {opened?.ok && (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-2 text-sm leading-relaxed text-zinc-400">
            {opened.reason} <span className="text-zinc-600">· sealed by {opened.sealedBy} · commitment {opened.commitment}…</span>
          </motion.p>
        )}
        {opened && !opened.ok && <p className="mt-2 text-xs text-rose-300">{opened.error}</p>}
      </div>
      <div className="text-right">
        <div className="text-[15px] font-medium tabular-nums text-zinc-100">{usd(r.amount)}</div>
        <TimeAgo iso={r.timestamp} className="text-[11px] text-zinc-600" />
      </div>
    </div>
  );
}

/** Feed row: tap to see why (per-signal bars + where the merchant name came from). */
function ExpandableRow({ r }: { r: FeedItem }) {
  const [open, setOpen] = useState(false);
  if (r.private) return <ChargeRow r={r} />; // nothing to explain: the reasons are sealed
  return (
    <div className={`transition-colors ${open ? "bg-white/[0.02]" : "hover:bg-white/[0.015]"}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="block w-full text-left">
        <ChargeRow r={r} />
      </button>
      <ChargeDetail id={r.id} open={open} />
    </div>
  );
}

export function LiveFeed({ feed, oasisLive = false }: { feed: FeedItem[]; oasisLive?: boolean }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
        <h2 className="text-sm font-medium text-zinc-300">Charges</h2>
        <div className="flex gap-1.5">
          <PoweredBy by="MongoDB" />
          <PoweredBy by="Gemini" />
          {feed.some((r) => r.private) && <PoweredBy by="Oasis" mock={!oasisLive} />}
        </div>
      </div>
      {feed.length === 0 ? (
        <Empty title="No charges yet" hint="Hit “Simulate day” to stream in a day of spend." />
      ) : (
        <ul className="divide-y divide-white/[0.05]">
          <AnimatePresence initial={false}>
            {feed.map((r) => (
              <motion.li key={r.id} {...rowMotion}>
                <ExpandableRow r={r} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Card>
  );
}

function ApprovalRow({ a }: { a: ApprovalItem }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (fn: typeof approveCharge) =>
    start(async () => {
      setError(null);
      const r = await fn(a.id);
      if (!r.ok) setError(r.error);
    });
  const payable = a.payoutAmount ?? a.amount;
  return (
    <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2.5">
          <TierTag tier={a.tier} />
          <span className="truncate text-[15px] font-medium text-zinc-100">{a.merchant}</span>
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          {a.employeeName} · {clockTime(a.timestamp)} · <TimeAgo iso={a.decidedAt ?? a.timestamp} />
        </p>
        {a.reason && <p className="mt-2 text-sm text-zinc-300">{a.reason}</p>}
        {a.holdReason && <p className="mt-1 text-sm text-sky-300/80">Held: {a.holdReason}</p>}
        <Signals signals={a.signals} />
        {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
      </div>
      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
        <div className="text-right">
          <div className="text-xl font-semibold tabular-nums text-zinc-100">{usd(payable)}</div>
          {payable < a.amount && <div className="text-xs tabular-nums text-zinc-500">of {usd(a.amount)} charged</div>}
        </div>
        <div className="flex gap-2">
          <button
            disabled={pending}
            onClick={() => act(rejectCharge)}
            className="h-10 rounded-lg border border-white/10 px-4 text-sm font-medium text-zinc-300 transition hover:bg-white/5 disabled:opacity-40"
          >
            Reject
          </button>
          <button
            disabled={pending}
            onClick={() => act(approveCharge)}
            className="h-10 rounded-lg bg-emerald-400 px-4 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-300 disabled:opacity-40"
          >
            {pending ? "Paying…" : `Approve & pay`}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Approvals({ items }: { items: ApprovalItem[] }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
        <h2 className="text-sm font-medium text-zinc-300">
          Waiting on a manager <span className="ml-1 tabular-nums text-zinc-500">{items.length}</span>
        </h2>
        <PoweredBy by="Stripe" />
      </div>
      {items.length === 0 ? (
        <Empty title="Inbox zero" hint="Charges over $100 or past the $400 daily cap land here." />
      ) : (
        <ul className="divide-y divide-white/[0.05]">
          <AnimatePresence initial={false}>
            {items.map((a) => (
              <motion.li key={a.id} {...rowMotion}>
                <ApprovalRow a={a} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Card>
  );
}

function Question({ q }: { q: FeedItem }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const answer = (a: "work" | "personal") =>
    start(async () => {
      setError(null);
      const r = await answerQuestion(q.id, a);
      if (!r.ok) setError(r.error);
    });
  return (
    <div className="px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate font-medium text-zinc-100">{q.merchant}</span>
        <span className="tabular-nums text-zinc-100">{usd(q.amount)}</span>
      </div>
      {q.reason && <p className="mt-1 text-sm text-zinc-400">{q.reason}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          disabled={pending}
          onClick={() => answer("personal")}
          className="h-11 rounded-lg border border-white/10 text-sm font-medium text-zinc-300 transition hover:bg-white/5 disabled:opacity-40"
        >
          Personal
        </button>
        <button
          disabled={pending}
          onClick={() => answer("work")}
          className="h-11 rounded-lg bg-emerald-400 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-300 disabled:opacity-40"
        >
          Work, pay me
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
    </div>
  );
}

export function EmployeeView({
  employees,
  detail,
  onSelect,
  oasisLive = false,
}: {
  employees: EmployeeSummary[];
  detail: EmployeeDetail | null;
  onSelect: (id: string) => void;
  oasisLive?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {employees.map((e) => {
          const active = detail?.employee.id === e.id;
          return (
            <button
              key={e.id}
              onClick={() => onSelect(e.id)}
              className={`flex shrink-0 items-center gap-2.5 rounded-full border px-3 py-1.5 text-sm transition ${
                active ? "border-emerald-400/40 bg-emerald-400/10 text-zinc-100" : "border-white/[0.08] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-white/10 text-[11px] font-semibold text-zinc-200">
                {e.name.split(" ").map((p) => p[0]).join("")}
              </span>
              {e.name}
            </button>
          );
        })}
      </div>

      {!detail ? (
        <Card>
          <Empty title="Pick an employee" hint="See what the agent did for them today." />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Card className="p-5">
                <p className="text-xs uppercase tracking-wider text-zinc-500">Paid back today</p>
                <Ticker value={detail.paidToday} className="mt-2 block text-3xl font-semibold text-emerald-300" />
              </Card>
              <Card className="p-5">
                <p className="text-xs uppercase tracking-wider text-zinc-500">Paid back, 60 days</p>
                <Ticker value={detail.paidTotal} className="mt-2 block text-3xl font-semibold text-zinc-100" />
              </Card>
            </div>
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                <span className="text-sm font-medium text-zinc-300">Recent charges</span>
                {detail.charges.some((r) => r.private) && <PoweredBy by="Oasis" mock={!oasisLive} />}
              </div>
              <ul className="divide-y divide-white/[0.05]">
                <AnimatePresence initial={false}>
                  {detail.charges.map((r) => (
                    <motion.li key={r.id} {...rowMotion}>
                      {r.private ? <PrivateRow r={r} /> : <ChargeRow r={r} showName={false} />}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            </Card>
          </div>

          <div className="order-first space-y-4 lg:order-none">
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                <h3 className="text-sm font-medium text-zinc-300">
                  Questions for {detail.employee.name.split(" ")[0]}
                  <span className="ml-1.5 tabular-nums text-zinc-500">{detail.pending.length}</span>
                </h3>
              </div>
              {detail.pending.length === 0 ? (
                <Empty title="Nothing to answer" />
              ) : (
                <ul className="divide-y divide-white/[0.05]">
                  <AnimatePresence initial={false}>
                    {detail.pending.map((q) => (
                      <motion.li key={q.id} {...rowMotion}>
                        <Question q={q} />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </Card>

            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                <h3 className="text-sm font-medium text-zinc-300">Texts</h3>
                <PoweredBy by="Twilio" />
              </div>
              {detail.texts.length === 0 ? (
                <Empty title="No texts yet" />
              ) : (
                <div className="flex flex-col gap-2 p-4">
                  <AnimatePresence initial={false}>
                    {detail.texts.map((t) => (
                      <motion.div
                        key={t.sid + t.createdAt}
                        layout
                        initial={{ opacity: 0, y: 8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        className="max-w-[90%] self-start rounded-2xl rounded-bl-md bg-white/[0.06] px-3.5 py-2 text-sm text-zinc-200"
                      >
                        {t.body}
                        <TimeAgo iso={t.createdAt} className="mt-0.5 block text-[10px] text-zinc-500" />
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
