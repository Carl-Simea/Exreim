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
  work: { label: "Work", cls: "text-emerald-300", dot: "bg-emerald-400" },
  unsure: { label: "Unsure", cls: "text-amber-300", dot: "bg-amber-300" },
  personal: { label: "Personal", cls: "text-zinc-400", dot: "bg-zinc-500" },
};

export function TierTag({ tier }: { tier: Tier | null }) {
  const t = tier ? TIER[tier] : { label: "Scoring", cls: "text-zinc-400", dot: "animate-pulse bg-zinc-500" };
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${t.cls}`}>
      <span className={`h-2 w-2 rounded-full ${t.dot}`} />
      {t.label}
    </span>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  paid: { label: "Paid", cls: "text-emerald-300" },
  needs_approval: { label: "Needs approval", cls: "text-sky-300" },
  unsure: { label: "Asked by text", cls: "text-amber-300" },
  rejected: { label: "Rejected", cls: "text-rose-300" },
  personal: { label: "Personal", cls: "text-zinc-500" },
  work: { label: "Approved", cls: "text-emerald-300" },
  new: { label: "Scoring", cls: "text-zinc-500" },
};

export function StatusText({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "text-zinc-400" };
  return <span className={`text-[13px] ${s.cls}`}>{s.label}</span>;
}

export type Sponsor = "MongoDB" | "Gemini" | "Twilio" | "Stripe" | "Oasis" | "You.com" | "Cognee" | "Nimble" | "Archil" | "Monk";

export function PoweredBy({ by, mock, label, className }: { by: Sponsor; mock?: boolean; label?: string; className?: string }) {
  return (
    <span
      className={`text-[12px] text-zinc-600 ${className ?? ""}`}
      title={mock ? `${by} (mock mode: no API key set)` : `Powered by ${by}${label ? ` ${label}` : ""}`}
    >
      {by}
      {label && ` ${label}`}
      {mock && " (mock)"}
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-[20px] bg-zinc-900 ${className ?? ""}`}>{children}</div>;
}

export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-[17px] font-semibold text-zinc-200">{title}</p>
      {hint && <p className="mt-1 text-[15px] text-zinc-500">{hint}</p>}
    </div>
  );
}

const GLYPHS: { match: RegExp; tint: string; d: string }[] = [
  { match: /ride|taxi|transport|car|parking|gas|fuel|transit/i, tint: "#0a84ff", d: "M5 16v2M19 16v2M4 16h16v-4l-2-5H6l-2 5v4zM4 12h16M7.5 14h.01M16.5 14h.01" },
  { match: /restaurant|meal|food|dining|coffee|cafe|bar|grocer/i, tint: "#ff9f0a", d: "M7 3v7a2 2 0 002 2v9M11 3v7a2 2 0 01-2 2M9 3v6M17 21V3c-2 1-3 4-3 7v3h3" },
  { match: /flight|air|travel/i, tint: "#64d2ff", d: "M3 13l18-8-8 18-2-8-8-2z" },
  { match: /hotel|lodging/i, tint: "#bf5af2", d: "M3 19V6M3 15h18v4M3 11h13a5 5 0 015 4M7.5 9h.01" },
  { match: /stream|entertain|subscri|software|saas/i, tint: "#ff375f", d: "M4 6h16v12H4zM10 9l5 3-5 3z" },
  { match: /pharm|retail|shop|office|supplies|store/i, tint: "#30d158", d: "M5 8h14l-1 12H6L5 8zM9 8V6a3 3 0 016 0v2" },
];

/** Round category symbol, so a row is recognisable before it is read. */
export function CategoryIcon({ category, size = 40 }: { category: string; size?: number }) {
  const g = GLYPHS.find((x) => x.match.test(category)) ?? { tint: "#8e8e93", d: "M3 7h18v11H3zM3 11h18" };
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: `${g.tint}26`, color: g.tint }}>
      <svg viewBox="0 0 24 24" width={size * 0.52} height={size * 0.52} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d={g.d} />
      </svg>
    </span>
  );
}
