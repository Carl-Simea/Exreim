"use client";

import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";
import { timeAgo, usd } from "@/lib/format";
import type { Tier } from "@/lib/types";

/** One shared 1s clock so every "2s ago" on screen ticks together. */
let listeners: Array<(n: number) => void> = [];
let timer: ReturnType<typeof setInterval> | null = null;
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    listeners.push(setNow);
    if (!timer) timer = setInterval(() => listeners.forEach((l) => l(Date.now())), 1000);
    return () => {
      listeners = listeners.filter((l) => l !== setNow);
      if (!listeners.length && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  return now;
}

export function TimeAgo({ iso, className }: { iso: string | null; className?: string }) {
  const now = useNow();
  if (!iso) return null;
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {timeAgo(iso, now)}
    </time>
  );
}

/** Number that ticks from its previous value to the new one. */
export function Ticker({
  value,
  format = usd,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => {
    const controls = animate(mv, value, { duration: 0.9, ease: [0.16, 1, 0.3, 1] });
    return () => controls.stop();
  }, [mv, value]);
  return <motion.span className={`tabular-nums ${className ?? ""}`}>{text}</motion.span>;
}

const TIER: Record<Tier, { label: string; cls: string; dot: string }> = {
  work: { label: "Work", cls: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/25", dot: "bg-emerald-400" },
  unsure: { label: "Unsure", cls: "text-amber-200 bg-amber-300/10 ring-amber-300/25", dot: "bg-amber-300" },
  personal: { label: "Personal", cls: "text-zinc-400 bg-white/[0.04] ring-white/10", dot: "bg-zinc-500" },
};

export function TierTag({ tier }: { tier: Tier | null }) {
  if (!tier) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium text-zinc-500 ring-1 ring-inset ring-white/10">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-500" />
        Scoring
      </span>
    );
  }
  const t = TIER[tier];
  return (
    <motion.span
      key={tier}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35 }}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${t.cls}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />
      {t.label}
    </motion.span>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  paid: { label: "Paid", cls: "text-emerald-300" },
  needs_approval: { label: "Needs approval", cls: "text-sky-300" },
  unsure: { label: "Asked employee", cls: "text-amber-200" },
  rejected: { label: "Rejected", cls: "text-rose-300" },
  personal: { label: "Personal", cls: "text-zinc-500" },
  work: { label: "Approved", cls: "text-emerald-300/80" },
  new: { label: "Scoring", cls: "text-zinc-500" },
};

export function StatusText({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "text-zinc-400" };
  return <span className={`text-xs ${s.cls}`}>{s.label}</span>;
}

export type Sponsor = "MongoDB" | "Gemini" | "Twilio" | "Stripe" | "Oasis" | "You.com" | "Cognee" | "Nimble" | "Archil" | "Monk";

export function PoweredBy({ by, mock, label, className }: { by: Sponsor; mock?: boolean; label?: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border border-white/[0.06] bg-white/[0.02] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500 ${className ?? ""}`}
      title={mock ? `${by} (mock mode: no API key set)` : `Powered by ${by}${label ? ` ${label}` : ""}`}
    >
      <span className="text-zinc-600">by</span> {by}
      {label && <span className="normal-case tracking-normal text-zinc-600">{label}</span>}
      {mock && <span className="text-zinc-600">· mock</span>}
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-white/[0.06] bg-[#0f1013] shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] ${className ?? ""}`}>
      {children}
    </div>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-6 py-16 text-center">
      <p className="text-sm text-zinc-300">{title}</p>
      {hint && <p className="mt-1 text-sm text-zinc-500">{hint}</p>}
    </div>
  );
}
