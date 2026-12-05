"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import ReceiptBoxes from "@/app/components/ReceiptBoxes";

type Bar = { key: string; label: string; weight: number; value: number; contribution: number; note?: string; applicable: boolean };
type Text = { to: string; body: string; createdAt: string };
type Status = {
  tx: { id: string; status: string; merchant: string; amount: number } | null;
  decision: { tier: string; reason: string; amountPaid?: number; paidAt?: string; private?: boolean } | null;
  payout: { status: string; amount: number; policy?: { excluded?: { item: string; reason: string }[] }; rebill?: { invoiceNumber: string; clientName: string; amount: number; status: string } } | null;
  texts: Text[];
  timing: { systemMs: number; totalMs: number } | null;
  paidCount: number;
};

// the /checkout cart: toilet paper + office supplies, one personal item for the policy to cut
const CART = [
  { name: "Ultra Soft Toilet Paper (12 Mega Rolls)", quantity: 1, price: 14.2 },
  { name: "Copy Paper, 8.5 x 11 (500 sheets)", quantity: 1, price: 10.99 },
  { name: "Dry-Erase Markers (4 pack)", quantity: 1, price: 7.49 },
  { name: "Snacks Variety Pack (30 ct)", quantity: 1, price: 7.99 },
];
const SUBTOTAL = Math.round(CART.reduce((s, i) => s + i.price, 0) * 100) / 100;
const TOTAL = Math.round(SUBTOTAL * 1.0625 * 100) / 100;

const randomPhone = () => `+1917555${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const fmt = (ms: number) => `${Math.floor(ms / 1000)}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}s`;

async function post(body: object) {
  const res = await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.json();
}
async function status(tx: string, phone: string): Promise<Status> {
  return (await fetch(`/api/demo?tx=${encodeURIComponent(tx)}&phone=${encodeURIComponent(phone)}`, { cache: "no-store" })).json();
}

type Phase = "idle" | "charging" | "asked" | "replying" | "paid" | "error";

export default function Stage() {
  const [phone, setPhone] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txId, setTxId] = useState<string | null>(null);
  const [tier, setTier] = useState<{ tier: string; score: number; reason: string } | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [st, setSt] = useState<Status | null>(null);
  const [startAt, setStartAt] = useState<number | null>(null);
  const [stopAt, setStopAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const raf = useRef<number | null>(null);

  useEffect(() => setPhone(randomPhone()), []);

  // stopwatch: runs from "Buy" until the paid-back text lands
  useEffect(() => {
    if (startAt == null || stopAt != null) return;
    const tick = () => {
      setNow(performance.now());
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [startAt, stopAt]);
  const elapsed = startAt == null ? 0 : (stopAt ?? now) - startAt;

  const poll = useCallback(async (tx: string, ph: string) => {
    for (let i = 0; i < 60; i++) {
      const s = await status(tx, ph).catch(() => null);
      if (s) {
        setSt(s);
        if (s.payout?.status === "paid" || s.tx?.status === "paid") {
          setStopAt(performance.now());
          setPhase("paid");
          return;
        }
        if (s.payout && ["rejected", "needs_approval", "failed"].includes(s.payout.status)) {
          setStopAt(performance.now());
          setPhase("error");
          setError(`Payout ${s.payout.status.replace("_", " ")}`);
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }, []);

  async function buy() {
    setError(null);
    setSt(null);
    setBars([]);
    setTier(null);
    setStopAt(null);
    setStartAt(performance.now());
    setPhase("charging");
    try {
      const res = await fetch("/api/charge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, merchant: "Staples", category: "office_supplies", amount: TOTAL, items: CART, lat: 40.7549, lng: -73.984, timestamp: new Date().toISOString(), demo: true }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `charge failed (${res.status})`);
      setTxId(j.transaction.id);
      setTier(j.score);
      setBars((j.score.bars ?? []).filter((b: Bar) => b.applicable));
      setPhase(j.score.tier === "unsure" ? "asked" : "paid");
      const s = await status(j.transaction.id, phone);
      setSt(s);
      if (j.score.tier !== "unsure") void poll(j.transaction.id, phone);
    } catch (e) {
      setPhase("error");
      setStopAt(performance.now());
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function replyY() {
    if (!txId) return;
    setPhase("replying");
    await post({ action: "reply", phone, text: "Y", transactionId: txId });
    await poll(txId, phone);
  }

  function again() {
    setPhone(randomPhone());
    setPhase("idle");
    setStartAt(null);
    setStopAt(null);
    setTxId(null);
    setSt(null);
    setBars([]);
    setTier(null);
    setError(null);
  }

  const running = startAt != null && stopAt == null;

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">Exreim · live demo</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">Buy it. Text Y. Paid back.</h1>
        </div>
        <ResetButton />
      </header>

      {/* ---------- 1. the main loop ---------- */}
      <section className="mt-8 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[12px] uppercase tracking-wide text-zinc-500">Stopwatch</p>
              <p data-testid="stopwatch" data-running={running ? "1" : "0"} className={`font-mono text-5xl font-semibold tabular-nums sm:text-6xl ${phase === "paid" ? "text-emerald-400" : "text-zinc-50"}`}>
                {fmt(elapsed)}
              </p>
              {st?.timing && phase === "paid" && (
                <p className="mt-1 text-[12px] text-zinc-500">system time {fmt(st.timing.systemMs)} · the rest was you typing Y</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-[12px] uppercase tracking-wide text-zinc-500">Paid back total</p>
              <p data-testid="paid-count" className="font-mono text-2xl tabular-nums text-zinc-200">{st?.paidCount ?? "–"}</p>
            </div>
          </div>

          <div className="mt-5 rounded-xl bg-zinc-950/60 p-4 ring-1 ring-zinc-800">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-zinc-300">Staples · toilet paper, copy paper, markers, snacks</p>
              <p className="font-mono text-sm text-zinc-100">{usd(TOTAL)}</p>
            </div>
            <label className="mt-3 block text-[12px] text-zinc-500" htmlFor="demo-phone">Phone (any number works)</label>
            <input
              id="demo-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ""))}
              className="mt-1 w-full rounded-lg bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 ring-1 ring-zinc-700 outline-none focus:ring-emerald-500"
            />
            <div className="mt-4 flex flex-wrap gap-2">
              {phase === "idle" && (
                <button data-testid="buy" onClick={buy} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">
                  Buy with your card
                </button>
              )}
              {phase === "asked" && (
                <button data-testid="reply-y" onClick={replyY} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">
                  Reply Y
                </button>
              )}
              {(phase === "charging" || phase === "replying") && <span className="py-2.5 text-sm text-zinc-400">Working…</span>}
              {(phase === "paid" || phase === "error") && (
                <button data-testid="again" onClick={again} className="rounded-lg bg-zinc-800 px-4 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-700">
                  Run again (new number)
                </button>
              )}
            </div>
            {error && <p className="mt-3 text-sm text-rose-400">{error}</p>}
          </div>

          {/* signals */}
          <div className="mt-5">
            <div className="flex items-baseline justify-between">
              <p className="text-[12px] uppercase tracking-wide text-zinc-500">Signals</p>
              {tier && (
                <p data-testid="tier" className="text-[12px] text-zinc-400">
                  score {tier.score.toFixed(2)} · <span className={tier.tier === "unsure" ? "text-amber-300" : tier.tier === "work" ? "text-emerald-300" : "text-zinc-300"}>{tier.tier}</span>
                </p>
              )}
            </div>
            <ul className="mt-2 space-y-2" data-testid="signals">
              {(bars.length ? bars : PLACEHOLDER_BARS).map((b, i) => (
                <li key={b.key} className="grid grid-cols-[88px_1fr] items-center gap-3 text-[12px]">
                  <span className="truncate text-zinc-400">{b.label}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
                    <motion.div
                      className={`h-full rounded-full ${b.value >= 0.6 ? "bg-emerald-400" : b.value >= 0.3 ? "bg-amber-400" : "bg-zinc-500"}`}
                      initial={{ width: 0 }}
                      animate={{ width: bars.length ? `${Math.max(3, b.value * 100)}%` : "0%" }}
                      transition={{ duration: 0.6, delay: i * 0.08, ease: "easeOut" }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            {tier && <p className="mt-3 text-sm leading-relaxed text-zinc-300">{tier.reason}</p>}
          </div>
        </div>

        <Phone texts={st?.texts ?? []} phone={phone} paid={phase === "paid"} />
      </section>

      <Sneaks />
      <ClientDinner />
    </main>
  );
}

const PLACEHOLDER_BARS: Bar[] = ["Calendar", "Trip", "Office", "Merchant", "History", "Receipt"].map((label) => ({
  key: label, label, weight: 0, value: 0, contribution: 0, applicable: true,
}));

function Phone({ texts, phone, paid }: { texts: Text[]; phone: string; paid: boolean }) {
  return (
    <div className="mx-auto w-full max-w-[340px] rounded-[2.2rem] border border-zinc-700 bg-zinc-950 p-3 shadow-2xl">
      <div className="rounded-[1.7rem] bg-zinc-900 px-3 pb-4 pt-3">
        <p className="text-center text-[11px] text-zinc-500">Messages · {phone || "…"}</p>
        <div data-testid="texts" className="mt-3 flex min-h-[260px] flex-col gap-2">
          {texts.length === 0 && <p className="mt-20 text-center text-[13px] text-zinc-600">Texts show up here</p>}
          {texts.map((t, i) => (
            <motion.p
              key={`${t.createdAt}-${i}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-snug ${/^Paid back/.test(t.body) ? "bg-emerald-600 text-white" : "bg-zinc-800 text-zinc-100"}`}
            >
              {t.body.replace(/\shttps?:\/\/\S+$/, "")}
            </motion.p>
          ))}
          {paid && <p className="mt-auto text-center text-[11px] text-emerald-400">Paid back · ledger written</p>}
        </div>
      </div>
    </div>
  );
}

type SneakResult = { tier?: string; status?: string; reason?: string; paid?: number; text?: string; error?: string };

function Sneaks() {
  const [res, setRes] = useState<Record<string, SneakResult>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const items = [
    { key: "beer", label: "Beer with lunch", hint: "Burger + 2 IPAs" },
    { key: "giftcard", label: "Gift card", hint: "$100 Visa gift card at Staples" },
    { key: "netflix", label: "Netflix", hint: "$15.49 subscription" },
  ] as const;

  async function run(item: string) {
    setBusy(item);
    const phone = randomPhone();
    try {
      const j = await post({ action: "sneak", item, phone });
      if (j.error) throw new Error(j.error);
      const s = await status(j.transactionId, phone);
      setRes((r) => ({
        ...r,
        [item]: {
          tier: j.score?.tier,
          status: s.tx?.status,
          reason: s.decision?.private
            ? "Personal. Sealed by Oasis: the company sees only the amount, not where or what."
            : s.payout?.policy?.excluded?.length
              ? s.payout.policy.excluded.map((x) => `${x.item}: ${x.reason}`).join("; ")
              : undefined,
          paid: s.payout?.amount,
          text: s.texts.at(-1)?.body.replace(/\shttps?:\/\/\S+$/, ""),
        },
      }));
    } catch (e) {
      setRes((r) => ({ ...r, [item]: { error: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-zinc-100">Try to sneak something through</h2>
      <p className="mt-1 text-sm text-zinc-500">The employee says &quot;yes, it&apos;s work&quot;. Policy still decides the money, in plain code.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {items.map((it) => {
          const r = res[it.key];
          const blocked = r && !r.error && (r.status === "rejected" || r.status === "personal" || (r.text && /excluded|isn't covered/.test(r.text)));
          return (
            <div key={it.key} data-testid={`sneak-${it.key}`} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
              <p className="font-medium text-zinc-100">{it.label}</p>
              <p className="text-[12px] text-zinc-500">{it.hint}</p>
              <button
                onClick={() => run(it.key)}
                disabled={busy !== null}
                className="mt-3 rounded-lg bg-zinc-800 px-3 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-50"
              >
                {busy === it.key ? "Charging…" : "Charge it"}
              </button>
              {r && (
                <div className="mt-3 text-[13px] leading-snug">
                  {r.error ? (
                    <p className="text-rose-400">{r.error}</p>
                  ) : (
                    <>
                      <p className={blocked ? "font-semibold text-rose-400" : "font-semibold text-emerald-400"} data-testid="verdict">
                        {r.status === "personal"
                          ? "Personal · hidden from company"
                          : r.status === "rejected"
                            ? "Blocked · $0 paid"
                            : blocked
                              ? `Blocked item cut · rest paid ${usd(r.paid ?? 0)}`
                              : `Paid ${usd(r.paid ?? 0)}`}
                      </p>
                      <p className="mt-1 text-zinc-400" data-testid="reason">{r.reason ?? r.text}</p>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ClientDinner() {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<{ reason?: string; paid?: number; rebill?: Status["payout"] extends infer P ? (P extends { rebill?: infer R } ? R : never) : never; text?: string; error?: string } | null>(null);

  async function run() {
    setBusy(true);
    const phone = randomPhone();
    try {
      const j = await post({ action: "client_dinner", phone });
      if (j.error) throw new Error(j.error);
      const s = await status(j.transactionId, phone);
      setR({ reason: j.score?.reason, paid: s.payout?.amount, rebill: s.payout?.rebill, text: s.texts.at(-1)?.body.replace(/\shttps?:\/\/\S+$/, "") });
    } catch (e) {
      setR({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10" data-testid="client-dinner">
      <h2 className="text-lg font-semibold text-zinc-100">Client dinner: paid back, then billed to the client</h2>
      <p className="mt-1 text-sm text-zinc-500">Gemini reads every line of the receipt. Green is paid, red is cut, with the reason on the line.</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,360px)_1fr]">
        <ReceiptBoxes sample="dinner" />
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
          <p className="text-sm text-zinc-300">Bayside Grill · on the calendar as &quot;Dinner w/ Northwind exec team&quot;</p>
          <button onClick={run} disabled={busy} className="mt-3 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
            {busy ? "Charging…" : "Charge the dinner"}
          </button>
          {r?.error && <p className="mt-3 text-sm text-rose-400">{r.error}</p>}
          {r && !r.error && (
            <div className="mt-4 space-y-3 text-sm">
              <p className="text-zinc-300">{r.reason}</p>
              {r.text && <p className="rounded-xl bg-emerald-600/90 px-3 py-2 text-white">{r.text}</p>}
              {r.rebill ? (
                <div data-testid="rebill" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="text-[12px] uppercase tracking-wide text-emerald-400">Monk rebill invoice</p>
                  <p className="mt-1 text-zinc-100">
                    {r.rebill.invoiceNumber} · {r.rebill.clientName} · {usd(r.rebill.amount)}
                  </p>
                  <p className="text-[12px] text-zinc-500">Money out to the employee comes back in from the client.</p>
                </div>
              ) : (
                <p className="text-zinc-500">No rebill yet.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function ResetButton() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  async function reset() {
    if (!confirm("Reset the demo? This wipes today's charges and reseeds the sample data.")) return;
    setState("busy");
    try {
      const j = await post({ action: "reset" });
      setState(j.ok ? "done" : "error");
    } catch {
      setState("error");
    }
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <button data-testid="reset" onClick={reset} disabled={state === "busy"} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-50">
      {state === "busy" ? "Resetting…" : state === "done" ? "Reset ✓" : state === "error" ? "Reset failed" : "Reset demo"}
    </button>
  );
}
