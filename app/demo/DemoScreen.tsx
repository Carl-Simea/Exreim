"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { DashboardData, FeedItem } from "@/lib/dashboard";
import { duration, usd } from "@/lib/format";
import type { Tier } from "@/lib/types";
import { prepareSimulation, resetDemo } from "../actions";
import { Card, PoweredBy, Ticker, TimeAgo } from "../components/ui";
import QRCode from "./QRCode";

type LiveMode = "connecting" | "live" | "polling";

/** Same contract as the dashboard: /api/stream (MongoDB change stream) with a 2s poll fallback. */
function useLive(): LiveMode {
  const router = useRouter();
  const [mode, setMode] = useState<LiveMode>("connecting");
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const refresh = () => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        router.refresh();
      }, 120);
    };
    const startPolling = () => {
      setMode("polling");
      poll ??= setInterval(() => document.visibilityState === "visible" && router.refresh(), 2000);
    };
    if (typeof EventSource === "undefined") {
      startPolling();
      return () => void (poll && clearInterval(poll));
    }
    let failures = 0;
    const es = new EventSource("/api/stream");
    es.addEventListener("mode", () => {
      failures = 0;
      setMode("live");
    });
    es.addEventListener("change", () => {
      failures = 0;
      refresh();
    });
    es.onerror = () => {
      if (++failures >= 4) {
        es.close();
        startPolling();
      }
    };
    return () => {
      es.close();
      if (poll) clearInterval(poll);
      if (t) clearTimeout(t);
    };
  }, [router]);
  return mode;
}

const TIERS: { tier: Tier; title: string; action: string; ring: string; text: string; dot: string; glow: string }[] = [
  {
    tier: "work",
    title: "Work",
    action: "Paid back instantly",
    ring: "border-emerald-400/25",
    text: "text-emerald-300",
    dot: "bg-emerald-400",
    glow: "from-emerald-400/[0.08]",
  },
  {
    tier: "unsure",
    title: "Unsure",
    action: "One text: reply Y or N",
    ring: "border-amber-300/25",
    text: "text-amber-200",
    dot: "bg-amber-300",
    glow: "from-amber-300/[0.07]",
  },
  {
    tier: "personal",
    title: "Personal",
    action: "Ignored. Nobody asks.",
    ring: "border-white/[0.08]",
    text: "text-zinc-400",
    dot: "bg-zinc-500",
    glow: "from-white/[0.03]",
  },
];

function TierColumn({ cfg, items }: { cfg: (typeof TIERS)[number]; items: FeedItem[] }) {
  const total = items.reduce((s, i) => s + i.amount, 0);
  return (
    <Card className={`flex min-h-0 flex-col overflow-hidden bg-gradient-to-b ${cfg.glow} to-transparent ${cfg.ring}`}>
      <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div>
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
            <h3 className={`text-sm font-semibold ${cfg.text}`}>{cfg.title}</h3>
          </div>
          <p className="mt-1 text-xs text-zinc-500">{cfg.action}</p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold tabular-nums tracking-tight text-zinc-100">{items.length}</div>
          <div className="text-[11px] tabular-nums text-zinc-500">{usd(total)}</div>
        </div>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-white/[0.05] overflow-hidden border-t border-white/[0.06]">
        <AnimatePresence initial={false}>
          {items.slice(0, 5).map((r) => (
            <motion.li
              key={r.id}
              layout
              initial={{ opacity: 0, y: -12, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="flex items-center justify-between gap-3 px-5 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-200">{r.merchant}</p>
                <p className="truncate text-[11px] text-zinc-500">
                  {r.employeeName} · <TimeAgo iso={r.paidAt ?? r.decidedAt ?? r.timestamp} />
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-medium tabular-nums text-zinc-100">{usd(r.amount)}</p>
                {r.paidAt && <p className="text-[11px] text-emerald-300">Paid</p>}
                {!r.paidAt && r.status === "unsure" && <p className="text-[11px] text-amber-200">Texted</p>}
                {!r.paidAt && r.status === "needs_approval" && <p className="text-[11px] text-sky-300">Manager</p>}
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
        {items.length === 0 && <li className="px-5 py-6 text-center text-xs text-zinc-600">Nothing yet</li>}
      </ul>
    </Card>
  );
}

function PaidBack({ data }: { data: DashboardData }) {
  const s = data.stats;
  const latest = data.feed.filter((f) => f.paidAt).sort((a, b) => (b.paidAt! < a.paidAt! ? -1 : 1))[0];
  const prev = useRef(s.paidToday);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (s.paidToday > prev.current) setBump((b) => b + 1);
    prev.current = s.paidToday;
  }, [s.paidToday]);

  return (
    <Card className="relative overflow-hidden border-emerald-400/20 bg-gradient-to-br from-emerald-400/[0.09] via-transparent to-transparent px-7 py-6">
      <AnimatePresence>
        {bump > 0 && (
          <motion.div
            key={bump}
            className="pointer-events-none absolute inset-0 bg-emerald-400/15"
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 1.4 }}
          />
        )}
      </AnimatePresence>
      <div className="relative flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-emerald-300/80">Paid back today</p>
          <div className="mt-2 text-6xl font-semibold tracking-tight text-emerald-300 sm:text-7xl xl:text-8xl">
            <Ticker value={s.paidToday} />
          </div>
          <p className="mt-2 text-sm text-zinc-400">
            <span className="tabular-nums text-zinc-200">{s.paidTodayCount}</span> {s.paidTodayCount === 1 ? "person" : "people"} paid back ·{" "}
            avg <span className="tabular-nums text-zinc-200">{s.avgSecondsToReimburse == null ? "–" : duration(s.avgSecondsToReimburse)}</span> from charge
            to cash
          </p>
        </div>
        <AnimatePresence mode="popLayout">
          {latest && (
            <motion.div
              key={latest.id}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-xl border border-white/[0.08] bg-black/30 px-4 py-3 text-right"
            >
              <p className="text-[11px] uppercase tracking-wider text-zinc-500">Latest payout</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-100">+{usd(latest.amountPaid ?? latest.amount)}</p>
              <p className="text-xs text-zinc-400">
                {latest.employeeName} · {latest.merchant}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Card>
  );
}

const EMPTY = {
  stats: { paidToday: 0, paidTodayCount: 0, avgSecondsToReimburse: null, autoHandledPct: null, chargesToday: 0, questionsAsked: 0 },
  feed: [],
} as unknown as DashboardData;

const STEPS = [
  { n: "1", title: "Scan & buy", body: "Toilet paper for the office, on your own card." },
  { n: "2", title: "Text Y", body: "Not sure? The agent texts once. Reply Y." },
  { n: "3", title: "Paid back", body: "Money lands in seconds. No receipt, no report." },
];

function LiveBadge({ mode }: { mode: LiveMode }) {
  const color = mode === "connecting" ? "bg-zinc-500" : "bg-emerald-400";
  return (
    <span className="inline-flex items-center gap-2 text-xs text-zinc-500">
      <span className="relative flex h-2 w-2">
        {mode !== "connecting" && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${color}`} />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
      </span>
      {mode === "live" ? "Live" : mode === "polling" ? "Live · polling" : "Connecting"}
    </span>
  );
}

export default function DemoScreen({ data, error, appUrl }: { data: DashboardData | null; error: string | null; appUrl: string | null }) {
  const router = useRouter();
  const live = useLive();
  const [starting, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [origin, setOrigin] = useState<string | null>(null);

  useEffect(() => {
    // a phone can't open localhost: prefer the public URL when the projector runs locally
    const here = window.location.origin;
    const local = /localhost|127\.0\.0\.1/.test(here);
    setOrigin(local && appUrl && !/localhost|127\.0\.0\.1/.test(appUrl) ? appUrl.replace(/\/$/, "") : here);
  }, [appUrl]);

  const checkoutUrl = origin ? `${origin}/checkout` : null;

  const startDemo = () =>
    start(async () => {
      setMsg(null);
      const r = await resetDemo();
      setMsg(r.ok ? { ok: true, text: `Fresh demo data · ${r.transactions} charges seeded` } : { ok: false, text: r.error });
      router.refresh();
    });

  const [sim, setSim] = useState<string | null>(null);
  const simulate = async () => {
    setMsg(null);
    const prep = await prepareSimulation();
    if (!prep.ok) return setMsg({ ok: false, text: prep.error });
    for (let i = 0; i < prep.charges.length; i++) {
      setSim(`Simulating ${i + 1}/${prep.charges.length}`);
      await fetch("/api/charge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prep.charges[i]) }).catch(() => null);
      router.refresh();
      await new Promise((r) => setTimeout(r, 30_000 / prep.charges.length));
    }
    setSim(null);
  };

  const byTier = (t: Tier) => (data?.feed ?? []).filter((f) => f.tier === t);

  return (
    <div className="min-h-[100dvh] bg-[#08090a] text-zinc-200"><main className="mx-auto flex min-h-[100dvh] max-w-[1600px] flex-col px-5 py-6 sm:px-10 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-[#1e3a8a] text-sm font-bold text-white">E</div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Exreim</h1>
            <p className="text-xs text-zinc-500">Live demo</p>
          </div>
          <span className="ml-2">
            <LiveBadge mode={live} />
          </span>
        </div>
        <div className="flex items-center gap-3">
          <AnimatePresence>
            {msg && (
              <motion.span
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={`text-xs ${msg.ok ? "text-zinc-400" : "text-rose-300"}`}
              >
                {msg.text}
              </motion.span>
            )}
          </AnimatePresence>
          <button
            onClick={simulate}
            disabled={starting || sim != null}
            className="h-10 rounded-lg border border-white/10 px-4 text-sm font-medium tabular-nums text-zinc-300 transition hover:bg-white/5 disabled:opacity-60"
          >
            {sim ?? "Simulate day"}
          </button>
          <Link href="/" className="h-10 rounded-lg border border-white/10 px-4 text-sm font-medium leading-10 text-zinc-300 transition hover:bg-white/5">
            Full dashboard
          </Link>
          <button
            onClick={startDemo}
            disabled={starting}
            className="h-10 rounded-lg bg-emerald-400 px-5 text-sm font-semibold text-emerald-950 shadow-[0_0_0_1px_rgba(52,211,153,0.4),0_8px_30px_-8px_rgba(52,211,153,0.6)] transition hover:bg-emerald-300 disabled:opacity-60"
          >
            {starting ? "Resetting…" : "Start demo"}
          </button>
        </div>
      </header>

      {error && (
        <Card className="mt-6 border-rose-400/20 px-5 py-4">
          <p className="text-sm text-rose-300">Can&apos;t reach the database</p>
          <p className="mt-1 text-xs text-zinc-500">{error}. Set MONGODB_URI, then hit Start demo.</p>
        </Card>
      )}

      <div className="mt-6 grid flex-1 gap-5 lg:grid-cols-[minmax(320px,420px)_1fr]">
        {/* left: scan to buy */}
        <Card className="flex flex-col items-center px-7 py-7 text-center">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-zinc-500">Judges: scan to buy</p>
          <div className="mt-5 w-full max-w-[340px] rounded-2xl bg-white p-3 shadow-[0_20px_60px_-20px_rgba(52,211,153,0.35)]">
            {checkoutUrl ? <QRCode value={checkoutUrl} className="block h-auto w-full" /> : <div className="aspect-square w-full" />}
          </div>
          <p className="mt-4 break-all font-mono text-xs text-zinc-500">{checkoutUrl ?? " "}</p>
          <ol className="mt-6 w-full space-y-3 text-left">
            {STEPS.map((s) => (
              <li key={s.n} className="flex gap-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/[0.06] text-xs font-semibold tabular-nums text-zinc-300">
                  {s.n}
                </span>
                <div>
                  <p className="text-sm font-medium text-zinc-100">{s.title}</p>
                  <p className="text-xs text-zinc-500">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-auto flex flex-wrap justify-center gap-1.5 pt-6">
            <PoweredBy by="MongoDB" />
            <PoweredBy by="Gemini" />
            <PoweredBy by="Twilio" />
            <PoweredBy by="Stripe" />
          </div>
        </Card>

        {/* right: paid back + tiers */}
        <div className="flex min-h-0 flex-col gap-5">
          <PaidBack data={data ?? EMPTY} />
          <div className="grid min-h-0 flex-1 gap-5 md:grid-cols-3">
            {TIERS.map((cfg) => (
              <TierColumn key={cfg.tier} cfg={cfg} items={byTier(cfg.tier)} />
            ))}
          </div>
        </div>
      </div>
    </main></div>
  );
}
