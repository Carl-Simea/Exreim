"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ApprovalItem, EmployeeDetail, EmployeeSummary, FeedItem } from "@/lib/dashboard";
import { clockTime, usd } from "@/lib/format";
import { answerQuestion, approveCharge, openPrivateCharge, rejectCharge, type OpenedPrivate } from "../actions";
import { ChargeDetail } from "./ChargeDetail";
import { Card, CategoryIcon, Empty, PoweredBy, StatusText, TierTag, TimeAgo, Ticker } from "./ui";

const rowMotion = {
  layout: "position",
  initial: { opacity: 0, y: -12 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, height: 0 },
  transition: { type: "spring", stiffness: 380, damping: 34 },
} as const;

const words = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const initials = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/).map((p) => p[0]).join("");

function Signals({ signals }: { signals: string[] }) {
  if (!signals.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5">
      {signals.map((s) => (
        <li key={s} className="rounded-full bg-zinc-800 px-2.5 py-1 text-[12px] text-zinc-300">
          {s}
        </li>
      ))}
    </ul>
  );
}

/** One line per charge. The agent's evidence opens on tap. */
function ChargeRow({ r, showName = true }: { r: FeedItem; showName?: boolean }) {
  if (r.private) return showName ? <SealedRow r={r} /> : <PrivateRow r={r} />;
  return <OpenRow r={r} showName={showName} />;
}

export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <rect x="3" y="7" width="10" height="7" rx="1.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function LockBadge() {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-zinc-800 text-zinc-400">
      <LockIcon className="h-4 w-4" />
    </span>
  );
}

/** Company view of a sealed personal charge: only the amount. Nothing to expand. */
function SealedRow({ r }: { r: FeedItem }) {
  return (
    <div className="flex items-center gap-3.5 px-4 py-3.5 sm:px-5">
      <LockBadge />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[17px] font-semibold text-zinc-400">Private charge</span>
        <span className="block truncate text-[14px] text-zinc-500">{r.employeeName}, sealed by Oasis</span>
      </span>
      <span className="text-[17px] tabular-nums text-zinc-100">{usd(r.amount)}</span>
    </div>
  );
}

/** Employee's own view of a sealed charge: locked by default, they can open it, the company can't. */
function PrivateRow({ r }: { r: FeedItem }) {
  const [opened, setOpened] = useState<OpenedPrivate | null>(null);
  const [pending, start] = useTransition();
  const show = () => start(async () => setOpened(await openPrivateCharge(r.id)));
  return (
    <div className="flex items-start gap-3.5 px-4 py-3.5 sm:px-5">
      <LockBadge />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] font-semibold text-zinc-300">{opened?.ok ? opened.merchant : "Private charge"}</p>
        <p className="text-[14px] text-zinc-500">Private, never shared. {clockTime(r.timestamp)}</p>
        {!opened?.ok && (
          <button onClick={show} disabled={pending} className="mt-1 text-[14px] text-sky-300 disabled:opacity-50">
            {pending ? "Unsealing" : "Only you can see this. Show"}
          </button>
        )}
        {opened?.ok && (
          <p className="mt-1 text-[14px] leading-snug text-zinc-400">
            {opened.reason} <span className="text-zinc-600">Sealed by {opened.sealedBy}, commitment {opened.commitment}</span>
          </p>
        )}
        {opened && !opened.ok && <p className="mt-1 text-[13px] text-rose-300">{opened.error}</p>}
      </div>
      <span className="text-[17px] tabular-nums text-zinc-100">{usd(r.amount)}</span>
    </div>
  );
}

function OpenRow({ r, showName }: { r: FeedItem; showName: boolean }) {
  const [open, setOpen] = useState(false);
  const status = r.paidAt ? "paid" : r.status;
  const partial = r.paidAt && r.amountPaid != null && r.amountPaid < r.amount;
  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.04] sm:px-5"
      >
        <CategoryIcon category={`${r.category} ${r.merchant}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold text-zinc-100">{r.merchant}</span>
          <span className="block truncate text-[14px] text-zinc-500">
            {showName ? `${r.employeeName}, ` : ""}
            {r.reason ?? "Waiting on the agent"}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[17px] tabular-nums text-zinc-100">{usd(r.amount)}</span>
          <StatusText status={status} />
        </span>
        <svg aria-hidden viewBox="0 0 8 14" className={`h-3 w-2 shrink-0 text-zinc-600 transition-transform ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M1 1l6 6-6 6" />
        </svg>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="pb-4 pl-[70px] pr-5 sm:pl-[74px]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <TierTag tier={r.tier} />
                <span className="text-[13px] text-zinc-500">
                  {words(r.category)}, {clockTime(r.timestamp)}, <TimeAgo iso={r.paidAt ?? r.decidedAt ?? r.timestamp} />
                </span>
              </div>
              {r.reason && <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-zinc-300">{r.reason}</p>}
              {partial && <p className="mt-1 text-[14px] text-zinc-500">{usd(r.amountPaid!)} paid, as the policy allows.</p>}
              <Signals signals={r.signals} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <ChargeDetail id={r.id} open={open} />
    </div>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <ul className="[&>li+li]:border-t [&>li+li]:border-white/[0.08]">
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
    </Card>
  );
}

export function LiveFeed({ feed, oasisLive = false }: { feed: FeedItem[]; oasisLive?: boolean }) {
  if (!feed.length) {
    return (
      <Card>
        <Empty title="No charges yet" hint="Choose Simulate day to stream in a day of spending." />
      </Card>
    );
  }
  return (
    <div>
      <List>
        {feed.map((r) => (
          <motion.li key={r.id} {...rowMotion}>
            <ChargeRow r={r} />
          </motion.li>
        ))}
      </List>
      {feed.some((r) => r.private) && <p className="mt-2 text-right"><PoweredBy by="Oasis" mock={!oasisLive} /></p>}
    </div>
  );
}

const primary = "h-11 rounded-full bg-sky-400 px-5 text-[15px] font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40";
const secondary = "h-11 rounded-full bg-zinc-800 px-5 text-[15px] font-semibold text-zinc-100 transition hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-40";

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
    <div className="p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <CategoryIcon category={`${a.category} ${a.merchant}`} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-semibold text-zinc-100">{a.merchant}</p>
          <p className="text-[14px] text-zinc-500">
            {a.employeeName}, {clockTime(a.timestamp)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[28px] font-semibold leading-none tracking-tight tabular-nums">{usd(payable)}</p>
          {payable < a.amount && <p className="mt-1 text-[13px] tabular-nums text-zinc-500">of {usd(a.amount)} charged</p>}
        </div>
      </div>
      {a.holdReason && <p className="mt-4 text-[15px] text-sky-300">Held: {a.holdReason}</p>}
      {a.reason && <p className="mt-1 max-w-prose text-[15px] leading-relaxed text-zinc-300">{a.reason}</p>}
      <Signals signals={a.signals} />
      {error && <p className="mt-3 text-[14px] text-rose-300">{error}</p>}
      <div className="mt-5 flex justify-end gap-2.5">
        <button disabled={pending} onClick={() => act(rejectCharge)} className={secondary}>
          Reject
        </button>
        <button disabled={pending} onClick={() => act(approveCharge)} className={primary}>
          {pending ? "Paying…" : "Approve and pay"}
        </button>
      </div>
    </div>
  );
}

export function Approvals({ items }: { items: ApprovalItem[] }) {
  if (!items.length) {
    return (
      <Card>
        <Empty title="Nothing to approve" hint="Large charges and anything past the daily cap wait here." />
      </Card>
    );
  }
  return (
    <List>
      {items.map((a) => (
        <motion.li key={a.id} {...rowMotion}>
          <ApprovalRow a={a} />
        </motion.li>
      ))}
    </List>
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
    <div className="rounded-[22px] bg-zinc-900 p-4">
      <p className="text-[13px] text-amber-300">Was this for work?</p>
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <span className="truncate text-[19px] font-semibold">{q.merchant}</span>
        <span className="text-[19px] font-semibold tabular-nums">{usd(q.amount)}</span>
      </div>
      {q.reason && <p className="mt-1 text-[14px] leading-snug text-zinc-400">{q.reason}</p>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button disabled={pending} onClick={() => answer("personal")} className={secondary}>
          Personal
        </button>
        <button disabled={pending} onClick={() => answer("work")} className={primary}>
          Work, pay me
        </button>
      </div>
      {error && <p className="mt-2 text-[14px] text-rose-300">{error}</p>}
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
    <div className="space-y-5">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {employees.map((e) => {
          const active = detail?.employee.id === e.id;
          return (
            <button
              key={e.id}
              onClick={() => onSelect(e.id)}
              aria-pressed={active}
              className={`flex shrink-0 items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 text-[15px] transition ${active ? "bg-zinc-100 text-zinc-950" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"}`}
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-zinc-600 text-[11px] font-semibold text-white">{initials(e.name)}</span>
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
        <div className="grid items-start gap-8 grid-cols-[minmax(0,1fr)] lg:grid-cols-[23rem_minmax(0,1fr)]">
          {/* the employee's phone */}
          <div className="mx-auto w-full max-w-[23rem] rounded-[48px] border border-zinc-700 bg-black p-4 pb-6 pt-8">
            <p className="text-center text-[14px] text-zinc-500">Paid back to {detail.employee.name.split(" ")[0]} today</p>
            <Ticker value={detail.paidToday} className="mt-1 block text-center text-[48px] font-semibold tracking-tight" />
            <div className="mt-6 space-y-3">
              <AnimatePresence initial={false}>
                {detail.pending.map((q) => (
                  <motion.div key={q.id} {...rowMotion}>
                    <Question q={q} />
                  </motion.div>
                ))}
              </AnimatePresence>
              {!detail.pending.length && <p className="rounded-[22px] bg-zinc-900 p-4 text-center text-[15px] text-zinc-400">No questions open.</p>}
              <Link
                href={`/cash?emp=${detail.employee.id}`}
                className="flex items-center justify-center gap-2 rounded-[22px] bg-sky-500/15 p-3.5 text-[15px] font-medium text-sky-300 transition hover:bg-sky-500/25"
              >
                Paid in cash? Add a receipt
              </Link>
            </div>
            <h3 className="mt-7 text-center text-[13px] text-zinc-500">Messages</h3>
            <div className="mt-3 flex flex-col gap-2">
              {!detail.texts.length && <p className="text-center text-[14px] text-zinc-600">No texts yet.</p>}
              <AnimatePresence initial={false}>
                {detail.texts.map((t) => (
                  <motion.div key={t.sid + t.createdAt} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-[85%] self-start">
                    <p className="rounded-[20px] rounded-bl-[6px] bg-zinc-800 px-3.5 py-2 text-[15px] leading-snug text-zinc-100">{t.body}</p>
                    <TimeAgo iso={t.createdAt} className="mt-1 block pl-2 text-[11px] text-zinc-600" />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-1">
              <h2 className="text-[22px] font-semibold tracking-tight">Recent charges</h2>
              <p className="text-[14px] text-zinc-500">
                <Ticker value={detail.paidTotal} className="text-zinc-200" /> paid back in 60 days
              </p>
            </div>
            <div className="mt-3">
              <List>
                {detail.charges.map((r) => (
                  <motion.li key={r.id} {...rowMotion}>
                    <ChargeRow r={r} showName={false} />
                  </motion.li>
                ))}
              </List>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
