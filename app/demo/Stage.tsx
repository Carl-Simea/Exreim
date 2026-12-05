"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { PoweredBy } from "@/app/components/ui";
import { usd } from "@/lib/format";
import type { DemoEvent, Signal } from "./_lib/events";

const STEP = 0.55; // seconds between signals lighting up

const TIER = {
  work: { label: "WORK", ring: "ring-emerald-400/60", text: "text-emerald-300", bg: "bg-emerald-400/10", glow: "shadow-[0_0_120px_rgba(52,211,153,0.35)]" },
  unsure: { label: "UNSURE", ring: "ring-amber-300/60", text: "text-amber-200", bg: "bg-amber-300/10", glow: "shadow-[0_0_120px_rgba(252,211,77,0.3)]" },
  personal: { label: "PERSONAL", ring: "ring-rose-400/60", text: "text-rose-300", bg: "bg-rose-400/10", glow: "shadow-[0_0_120px_rgba(251,113,133,0.3)]" },
} as const;

const LEAN: Record<Signal["lean"], { dot: string; bar: string; text: string }> = {
  work: { dot: "bg-emerald-400", bar: "bg-emerald-400", text: "text-emerald-300" },
  personal: { dot: "bg-rose-400", bar: "bg-rose-400", text: "text-rose-300" },
  neutral: { dot: "bg-zinc-500", bar: "bg-zinc-500", text: "text-zinc-400" },
};

const EMOJI: Record<DemoEvent["scenario"], string> = { office: "🧻", supplies: "🖨️", dinner: "🍽️", bar: "🍸", beer: "🍺", giftcard: "🎁", netflix: "📺" };

export type StoreQr = { slug: string; name: string; hint: string; color: string; url: string; path: string; size: number };
type Stats = { paidCount: number; paidTotal: number };

export default function Stage({ qrs, initial, initialStats, now, dinnerSize, warning }: { qrs: StoreQr[]; initial: DemoEvent[]; initialStats: Stats; now: number; dinnerSize: { width: number; height: number }; warning: string | null }) {
  const [events, setEvents] = useState(initial);
  const [stats, setStats] = useState(initialStats);
  const offset = useRef(now - Date.now()); // server clock minus this screen's clock
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch("/demo/api/state", { cache: "no-store" });
        const j = (await r.json()) as { now: number; events: DemoEvent[] } & Partial<Stats>;
        if (!alive || !Array.isArray(j.events)) return;
        offset.current = j.now - Date.now();
        setEvents(j.events);
        if (typeof j.paidCount === "number") setStats({ paidCount: j.paidCount, paidTotal: j.paidTotal ?? 0 });
      } catch {
        /* keep the last frame */
      }
    };
    const id = setInterval(tick, 600);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const latest = events[0] ?? null;
  const history = events.slice(1, 6);

  const dinner = async () => {
    setBusy(true);
    try {
      await fetch("/demo/api/buy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: "dinner", phone: "" }) });
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    await fetch("/demo/api/reset", { method: "POST" });
    setEvents([]);
    try {
      const j = (await (await fetch("/demo/api/state", { cache: "no-store" })).json()) as Stats;
      setStats({ paidCount: j.paidCount, paidTotal: j.paidTotal });
    } catch {
      /* next tick */
    }
  };

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-[#050506] text-zinc-100 antialiased lg:overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(52,211,153,0.08),transparent_60%)]" />
      {warning && (
        <a href="/policy" className="absolute left-1/2 top-3 z-10 max-w-[92vw] -translate-x-1/2 rounded-full bg-amber-400 px-4 py-1.5 text-[13px] font-semibold text-amber-950 shadow-lg">
          ⚠ {warning}
        </a>
      )}
      <div className="relative grid min-h-full grid-cols-1 gap-8 p-5 pb-14 lg:h-full lg:grid-cols-[minmax(360px,30vw)_1fr] lg:gap-[2.5vw] lg:p-[2.5vw]">
        {/* left: QR */}
        <aside className="flex min-h-0 flex-col">
          <p className="text-[clamp(12px,0.9vw,18px)] font-medium uppercase tracking-[0.2em] text-emerald-400">Live demo</p>
          <h1 className="mt-2 text-[clamp(26px,2.3vw,50px)] font-semibold leading-[1.05] tracking-tight">Pay with your card. Get paid back before you put your phone away.</h1>
          <div data-testid="paid-counter" className="mt-[1.4vw] flex items-baseline gap-3 rounded-2xl bg-emerald-400/[0.07] px-4 py-3 ring-1 ring-inset ring-emerald-300/20">
            <motion.span key={stats.paidCount} initial={{ scale: 1.25, color: "#a7f3d0" }} animate={{ scale: 1, color: "#6ee7b7" }} className="font-mono text-[clamp(30px,2.8vw,60px)] font-semibold leading-none tabular-nums">
              {stats.paidCount}
            </motion.span>
            <span className="text-[clamp(13px,1vw,20px)] text-zinc-300">
              paid back · <span className="tabular-nums text-zinc-100">{usd(stats.paidTotal)}</span> today
            </span>
          </div>
          <p className="mt-[1.4vw] text-[clamp(12px,0.85vw,17px)] uppercase tracking-[0.18em] text-zinc-500">Scan a store</p>
          <div data-testid="store-qrs" className="mt-2 grid grid-cols-2 gap-[1vw]">
            {qrs.map((q) => (
              <a key={q.slug} href={q.url} data-testid="store-qr" data-url={q.url} className="group flex min-w-0 flex-col items-center rounded-2xl bg-white/[0.03] p-[0.7vw] ring-1 ring-inset ring-white/[0.07] transition hover:bg-white/[0.06]">
                <div className="aspect-square w-full max-w-[21vh] rounded-xl bg-white p-[0.5vw]" style={{ boxShadow: `0 0 40px ${q.color}33` }}>
                  <svg viewBox={`0 0 ${q.size} ${q.size}`} className="block h-full w-full" shapeRendering="crispEdges" role="img" aria-label={`QR code for ${q.name}: ${q.url}`}>
                    <rect width={q.size} height={q.size} fill="#fff" />
                    <path d={q.path} fill="#09090b" />
                  </svg>
                </div>
                <p className="mt-2 flex w-full items-center justify-center gap-1.5 text-center text-[clamp(13px,1vw,20px)] font-semibold leading-tight text-zinc-100">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: q.color }} />
                  <span className="truncate">{q.name}</span>
                </p>
                <p className="w-full truncate text-center text-[clamp(11px,0.75vw,15px)] text-zinc-500">{q.hint}</p>
              </a>
            ))}
          </div>
          <p className="mt-3 text-center font-mono text-[clamp(11px,0.8vw,16px)] text-zinc-500">{(qrs[0]?.url ?? "").replace(/^https?:\/\//, "").replace(/\/[^/]*$/, "/…")}</p>
          <div className="mt-auto flex items-center gap-3 pt-4">
            <button onClick={dinner} disabled={busy} className="rounded-xl bg-white/[0.06] px-4 py-2.5 text-[clamp(13px,0.9vw,18px)] text-zinc-100 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.1] disabled:opacity-50">
              🍽️ Client dinner example
            </button>
            <a href="/scan" className="rounded-xl bg-white/[0.06] px-4 py-2.5 text-[clamp(13px,0.9vw,18px)] text-zinc-100 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.1]">
              📷 Scan a receipt
            </a>
          </div>
        </aside>

        {/* right: the newest charge */}
        <main className="flex min-h-0 min-w-0 flex-col">
          <AnimatePresence mode="wait">
            {latest ? <Live key={latest.id} ev={latest} offset={offset} dinnerSize={dinnerSize} /> : <Waiting key="waiting" />}
          </AnimatePresence>
          <div className="mt-auto flex gap-3 overflow-hidden pt-4">
            <AnimatePresence initial={false}>
              {history.map((e) => (
                <motion.div layout key={e.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="min-w-0 flex-1 rounded-2xl bg-white/[0.03] px-4 py-3 ring-1 ring-inset ring-white/[0.06]">
                  <p className="truncate text-[clamp(12px,0.85vw,16px)] text-zinc-400">
                    {EMOJI[e.scenario]} {e.merchant} · {usd(e.amount)}
                  </p>
                  <p className={`mt-0.5 truncate text-[clamp(13px,0.95vw,18px)] font-medium ${outcomeColor(e)}`}>{e.outcome.title}</p>
                  {e.messages?.[0] && (
                    <p className="mt-1 flex items-center gap-1.5 truncate text-[clamp(11px,0.75vw,14px)] text-zinc-500">
                      <ChannelBadge channel={e.messages[0].channel} /> {e.messages.length} message{e.messages.length === 1 ? "" : "s"}
                    </p>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </main>
      </div>
      <button onClick={reset} className="absolute bottom-3 right-3 rounded-md px-2 py-1 text-[11px] text-zinc-700 transition hover:bg-white/5 hover:text-zinc-400">
        reset
      </button>
    </div>
  );
}

const CHANNEL = {
  whatsapp: { label: "WhatsApp", cls: "bg-[#25D366]/15 text-[#5ee597] ring-[#25D366]/40" },
  sms: { label: "SMS", cls: "bg-sky-400/10 text-sky-300 ring-sky-300/30" },
} as const;

function ChannelBadge({ channel }: { channel: "sms" | "whatsapp" }) {
  const c = CHANNEL[channel] ?? CHANNEL.sms;
  return <span data-testid="channel-badge" data-channel={channel} className={`shrink-0 rounded-full px-2 py-0.5 text-[clamp(10px,0.7vw,13px)] font-semibold uppercase tracking-wide ring-1 ring-inset ${c.cls}`}>{c.label}</span>;
}

/** Every text this charge sent the buyer, and the channel it went through. */
function Messages({ ev }: { ev: DemoEvent }) {
  const list = ev.messages ?? [];
  if (!list.length) return null;
  return (
    <div data-testid="stage-messages" className="mt-[1.2vw] space-y-1.5">
      <p className="text-[clamp(11px,0.8vw,16px)] uppercase tracking-[0.18em] text-zinc-500">Messages to the buyer</p>
      {list.slice(-3).map((m, i) => (
        <motion.div key={`${m.at}-${i}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-start gap-2">
          <ChannelBadge channel={m.channel} />
          <p className="min-w-0 truncate text-[clamp(13px,1vw,20px)] text-zinc-300">{m.body}</p>
          <span data-testid="message-status" title={m.error ?? m.sid} className="shrink-0 font-mono text-[clamp(10px,0.7vw,13px)] text-zinc-600">
            {m.mocked ? "simulated" : m.failed ? `not sent · ${m.error?.split(" ")[0] ?? "error"}` : `${m.template ? "template · " : ""}${m.sid}${m.error ? ` · ${m.error.split(" ")[0]}` : ""}`}
          </span>
        </motion.div>
      ))}
    </div>
  );
}

function outcomeColor(e: DemoEvent) {
  const k = e.outcome.kind;
  return k === "paid" || k === "partial" ? "text-emerald-300" : k === "blocked" || k === "personal" ? "text-rose-300" : "text-amber-200";
}

function Waiting() {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="grid flex-1 place-items-center">
      <div className="text-center">
        <div className="mx-auto h-4 w-4 animate-ping rounded-full bg-emerald-400" />
        <p className="mt-6 text-[clamp(24px,2.4vw,48px)] font-semibold tracking-tight text-zinc-300">Waiting for the first purchase…</p>
        <p className="mt-2 text-[clamp(14px,1.1vw,22px)] text-zinc-500">Scan a store and pay with your card.</p>
      </div>
    </motion.div>
  );
}

function Stopwatch({ ev, offset }: { ev: DemoEvent; offset: React.RefObject<number> }) {
  const [, setT] = useState(0);
  useEffect(() => {
    if (ev.finishedAt) return;
    const id = setInterval(() => setT((n) => n + 1), 47);
    return () => clearInterval(id);
  }, [ev.finishedAt]);
  const end = ev.finishedAt ?? Date.now() + (offset.current ?? 0);
  const ms = Math.max(0, end - ev.startedAt);
  const s = Math.floor(ms / 1000);
  const label = ev.outcome.kind === "paid" || ev.outcome.kind === "partial" ? "buy → paid back" : ev.finishedAt ? "buy → decided" : "buy → …";
  return (
    <div>
      <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">{label}</p>
      <p data-testid="stopwatch" className={`font-mono text-[clamp(56px,6.2vw,140px)] font-semibold leading-none tabular-nums tracking-tight ${ev.finishedAt ? "text-zinc-50" : "text-emerald-300"}`}>
        {String(Math.floor(s / 60)).padStart(2, "0")}:{String(s % 60).padStart(2, "0")}
        <span className="text-[0.5em] text-zinc-500">.{String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}</span>
      </p>
    </div>
  );
}

function Live({ ev, offset, dinnerSize }: { ev: DemoEvent; offset: React.RefObject<number>; dinnerSize: { width: number; height: number } }) {
  const done = ev.finishedAt != null || ev.outcome.kind === "texted";
  const tierAt = ev.signals.length * STEP + 0.4;
  const tier = ev.tier ? TIER[ev.tier] : null;
  const blocked = ev.outcome.kind === "blocked" || ev.outcome.kind === "personal";
  return (
    <motion.section initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }} transition={{ duration: 0.4 }} className="flex min-h-0 flex-1 flex-col">
      {/* header: charge + stopwatch */}
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="min-w-0">
          <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">Newest charge</p>
          <p className="mt-1 truncate text-[clamp(32px,3.4vw,72px)] font-semibold leading-none tracking-tight">
            {EMOJI[ev.scenario]} {ev.merchant} <span className="tabular-nums text-zinc-400">{usd(ev.amount)}</span>
          </p>
          <p className="mt-2 truncate text-[clamp(13px,1vw,20px)] text-zinc-500">{ev.items.map((i) => (i.quantity > 1 ? `${i.quantity}× ${i.name}` : i.name)).join(" · ")}</p>
        </div>
        <div className="flex items-end gap-8">
          <Stopwatch ev={ev} offset={offset} />
          <div className="pb-2 text-right">
            <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">Industry average</p>
            <p className="text-[clamp(28px,2.8vw,60px)] font-semibold leading-none tracking-tight text-zinc-500 line-through decoration-rose-400/60 decoration-[3px]">2–4 weeks</p>
          </div>
        </div>
      </div>

      <div className={`mt-[2vw] grid min-h-0 flex-1 gap-[2vw] ${ev.scenario === "dinner" ? "grid-cols-[1fr_1fr_minmax(0,0.9fr)]" : "grid-cols-[1.1fr_1fr]"}`}>
        {/* signals */}
        <div className="min-w-0">
          <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">Scoring signals</p>
          <div className="mt-3 space-y-[0.8vw]">
            {!done && ev.signals.length === 0 && (
              <p className="flex items-center gap-3 text-[clamp(18px,1.5vw,30px)] text-zinc-400">
                <span className="h-3 w-3 animate-pulse rounded-full bg-emerald-400" /> Reading the charge…
              </p>
            )}
            {ev.signals.map((s, i) => (
              <motion.div
                key={`${s.label}-${i}`}
                initial={{ opacity: 0.08, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 + i * STEP, duration: 0.35 }}
                className="rounded-2xl bg-white/[0.03] px-[1.1vw] py-[0.8vw] ring-1 ring-inset ring-white/[0.06]"
              >
                <div className="flex items-center gap-3">
                  <motion.span initial={{ scale: 0.4, opacity: 0.3 }} animate={{ scale: [0.4, 1.6, 1], opacity: 1 }} transition={{ delay: 0.2 + i * STEP, duration: 0.5 }} className={`h-3 w-3 shrink-0 rounded-full ${LEAN[s.lean].dot}`} />
                  <span className="text-[clamp(16px,1.35vw,28px)] font-medium">{s.label}</span>
                  {s.note && <span className={`min-w-0 truncate text-[clamp(14px,1.1vw,22px)] ${LEAN[s.lean].text}`}>{s.note}</span>}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                  <motion.div className={`h-full rounded-full ${LEAN[s.lean].bar}`} initial={{ width: 0 }} animate={{ width: `${Math.round(s.strength * 100)}%` }} transition={{ delay: 0.3 + i * STEP, duration: 0.5, ease: [0.16, 1, 0.3, 1] }} />
                </div>
              </motion.div>
            ))}
          </div>
        </div>

        {/* tier + outcome */}
        <div className="flex min-w-0 flex-col">
          <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">Decision</p>
          {tier && done ? (
            <>
              <motion.div
                initial={{ opacity: 0, scale: 1.6, rotate: -6 }}
                animate={{ opacity: 1, scale: 1, rotate: -2 }}
                transition={{ delay: tierAt, type: "spring", stiffness: 260, damping: 18 }}
                className={`mt-3 self-start rounded-3xl px-[2vw] py-[0.8vw] ring-4 ring-inset ${tier.ring} ${tier.bg} ${tier.glow}`}
              >
                <span className={`text-[clamp(48px,5.4vw,120px)] font-black leading-none tracking-tight ${tier.text}`}>{tier.label}</span>
              </motion.div>
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: tierAt + 0.6, duration: 0.4 }} className="mt-[1.6vw]">
                <p className={`text-[clamp(34px,3.6vw,80px)] font-semibold leading-[1.05] tracking-tight tabular-nums ${blocked ? "text-rose-300" : ev.outcome.kind === "held" || ev.outcome.kind === "texted" ? "text-amber-200" : "text-emerald-300"}`}>
                  {blocked ? `⛔ ${ev.outcome.title}` : ev.outcome.title}
                </p>
                {ev.outcome.reason && <p className="mt-3 line-clamp-3 text-[clamp(16px,1.4vw,30px)] leading-snug text-zinc-300 first-letter:uppercase">{ev.outcome.reason}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {ev.source === "local" && <span className="rounded-full bg-white/[0.04] px-2.5 py-1 text-[12px] text-zinc-500 ring-1 ring-inset ring-white/10">scored locally (pipeline offline)</span>}
                  {ev.note && <span className="rounded-full bg-white/[0.04] px-2.5 py-1 text-[12px] text-zinc-500 ring-1 ring-inset ring-white/10">{ev.note}</span>}
                </div>
                <Messages ev={ev} />
              </motion.div>
            </>
          ) : (
            <p className="mt-3 text-[clamp(18px,1.5vw,30px)] text-zinc-500">…</p>
          )}
        </div>

        {/* dinner: receipt with boxes + Monk rebill */}
        {ev.scenario === "dinner" && <DinnerPanel ev={ev} size={dinnerSize} delay={tierAt + 1} />}
      </div>
    </motion.section>
  );
}

function DinnerPanel({ ev, size, delay }: { ev: DemoEvent; size: { width: number; height: number }; delay: number }) {
  const cut = new Map(ev.outcome.excluded.map((e) => [e.item, e.reason]));
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-[1vw]">
      <div className="flex items-center justify-between">
        <p className="text-[clamp(12px,0.9vw,18px)] uppercase tracking-[0.18em] text-zinc-500">Receipt</p>
        <PoweredBy by="Gemini" />
      </div>
      <div className="relative mx-auto shrink-0 overflow-hidden rounded-2xl" style={{ aspectRatio: `${size.width} / ${size.height}`, width: `min(100%, calc(28vh * ${(size.width / size.height).toFixed(4)}))` }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- code-drawn svg route */}
        <img src="/demo/dinner.svg" alt="Bayside Grill receipt" className="absolute inset-0 h-full w-full" />
        {ev.items.map((it, i) => {
          if (!it.box) return null;
          const [y0, x0, y1, x1] = it.box;
          const label = it.quantity > 1 ? `${it.quantity}× ${it.name}` : it.name;
          const reason = cut.get(label);
          return (
            <motion.div
              key={label}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: delay + i * 0.25 }}
              className={`absolute rounded-md ring-[3px] ${reason ? "bg-rose-500/15 ring-rose-500" : "bg-emerald-400/15 ring-emerald-500"}`}
              style={{ top: `${y0 / 10}%`, left: `${x0 / 10}%`, width: `${(x1 - x0) / 10}%`, height: `${(y1 - y0) / 10}%` }}
            >
              {reason && <span className="absolute right-[16%] top-1/2 max-w-[72%] -translate-y-1/2 truncate rounded-full bg-rose-500 px-2 py-0.5 text-[clamp(10px,0.75vw,14px)] font-semibold text-white shadow-lg">{reason}</span>}
            </motion.div>
          );
        })}
      </div>
      {ev.rebill && (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: delay + ev.items.length * 0.25 + 0.4 }} className="rounded-2xl bg-sky-400/[0.05] p-[1vw] ring-1 ring-inset ring-sky-300/20">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[clamp(12px,0.85vw,16px)] uppercase tracking-[0.16em] text-zinc-400">Rebilled to client</p>
            <PoweredBy by="Monk" mock={!ev.rebill.live} />
          </div>
          <p className="mt-1 text-[clamp(16px,1.3vw,26px)] text-zinc-100">
            Paid you <span className="tabular-nums text-emerald-300">{usd(ev.outcome.paid)}</span> → invoiced {ev.rebill.client} <span className="tabular-nums text-sky-300">{usd(ev.rebill.amount)}</span>
          </p>
          <p className="mt-0.5 truncate font-mono text-[clamp(11px,0.8vw,15px)] text-zinc-500">
            {ev.rebill.invoice} · {ev.rebill.terms} · beers not passed on
          </p>
        </motion.div>
      )}
    </div>
  );
}
