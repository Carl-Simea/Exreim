"use client";

import { useEffect, useRef, useState } from "react";
import * as z from "zod/mini";
import { usd } from "@/lib/format";
import { totals, type Store } from "@/app/demo/_lib/stores";

/**
 * Demo store checkout at /checkout/<store>. The buyer pays with their own card; "Place order" POSTs to
 * /demo/api/buy, which runs the real /api/charge pipeline (score -> text -> policy -> payout) and puts
 * the charge on the big screen. The confirmation then polls the charge every 1.5s until it's settled.
 */

export type WhatsApp = { joinUrl: string; number: string; code: string; qr: { d: string; size: number } };
type Channel = "sms" | "whatsapp";

const Cut = z.looseObject({ item: z.string(), reason: z.string(), amount: z.number() });
const Ev = z.looseObject({
  id: z.string(),
  amount: z.number(),
  tier: z.nullable(z.string()),
  outcome: z.looseObject({ kind: z.string(), paid: z.number(), title: z.string(), reason: z.string(), excluded: z.catch(z.array(Cut), []) }),
});
type Ev = z.infer<typeof Ev>;
const EvReply = z.looseObject({ event: Ev });

/** US numbers only (the +1 is shown). Area codes never start with 1, so a typed/pasted leading 1 is dropped. */
export function formatPhone(raw: string) {
  const d = raw.replace(/\D/g, "").replace(/^1+/, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
const digits = (p: string) => p.replace(/\D/g, "");

const SETTLED = new Set(["paid", "partial", "blocked", "personal"]);

type Status = { kind: "idle" } | { kind: "paying" } | { kind: "done"; ev: Ev; ms: number } | { kind: "error"; message: string };

export default function Checkout({ store, whatsapp = null }: { store: Store; whatsapp?: WhatsApp | null }) {
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [useWa, setUseWa] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const phoneRef = useRef<HTMLInputElement>(null);
  const { subtotal, tax, tip, total } = totals(store);
  const count = store.items.reduce((n, i) => n + i.quantity, 0);

  useEffect(() => {
    const saved = localStorage.getItem("checkout_phone");
    if (saved) setPhone(formatPhone(saved));
    if (localStorage.getItem("checkout_whatsapp") === "1") setUseWa(true);
  }, []);
  const channel: Channel = whatsapp && useWa ? "whatsapp" : "sms";

  function toggleWa(on: boolean) {
    setUseWa(on);
    localStorage.setItem("checkout_whatsapp", on ? "1" : "0");
  }

  async function pay() {
    if (status.kind === "paying") return;
    const d = digits(phone);
    if (d.length !== 10) {
      setPhoneError(d.length === 0 ? "Enter your mobile number. We text it to confirm your reimbursement." : "Enter all 10 digits of your mobile number.");
      phoneRef.current?.focus();
      phoneRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setPhoneError(null);
    setStatus({ kind: "paying" });
    const started = performance.now();
    localStorage.setItem("checkout_phone", d);
    try {
      const res = await fetch("/demo/api/buy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store: store.slug, phone: d, ...(whatsapp ? { whatsapp: channel === "whatsapp" } : {}) }),
      });
      const raw: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429) throw new Error("Too many orders in a row. Wait a minute and try again.");
        const msg = z.object({ error: z.string() }).safeParse(raw);
        throw new Error(msg.success ? msg.data.error : "Payment didn't go through. Try again.");
      }
      const ev = EvReply.safeParse(raw);
      if (!ev.success) throw new Error("Payment didn't go through. Try again.");
      setStatus({ kind: "done", ev: ev.data.event, ms: Math.round(performance.now() - started) });
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message : "Something went wrong. Try again." });
    }
  }

  if (status.kind === "done") return <Success store={store} initial={status.ev} total={total} phone={formatPhone(phone)} channel={channel} ms={status.ms} />;

  return (
    <Shell store={store}>
      <main className="mx-auto max-w-md px-4 pb-44 pt-4">
        <div className="flex items-baseline justify-between px-1">
          <h1 className="text-[22px] font-bold tracking-tight">Checkout</h1>
          <span className="text-sm text-zinc-500">
            {count} item{count === 1 ? "" : "s"}
          </span>
        </div>

        <section className="mt-3 overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <div className="flex items-center gap-2 border-b border-zinc-100 px-4 py-3 text-sm">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="min-w-0 truncate font-medium">{store.fulfillment}</span>
          </div>
          <ul className="divide-y divide-zinc-100">
            {store.items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3.5">
                <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-3xl ${i.tint}`}>{i.emoji}</div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium leading-tight">{i.name}</p>
                  <p className="mt-0.5 text-[13px] text-zinc-500">{i.detail}</p>
                  <p className="mt-0.5 text-[13px] text-zinc-400">Qty {i.quantity}</p>
                </div>
                <p className="shrink-0 text-[15px] font-semibold tabular-nums">{usd(i.price)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <label htmlFor="phone" className="text-[15px] font-semibold">
            Mobile number <span className="text-red-600">*</span>
          </label>
          <p className="mt-0.5 text-[13px] text-zinc-500">Required. We text you to confirm it was for work, then pay you back.</p>
          <div
            className={`mt-3 flex items-center rounded-xl border bg-white px-3 transition focus-within:ring-4 ${
              phoneError ? "border-red-500 focus-within:ring-red-500/10" : "border-zinc-300 focus-within:border-zinc-900 focus-within:ring-zinc-900/5"
            }`}
          >
            <span className="mr-2.5 flex shrink-0 select-none items-center gap-1 whitespace-nowrap border-r border-zinc-200 pr-2.5 text-[16px] text-zinc-600">
              <span aria-hidden>🇺🇸</span>+1
            </span>
            <input
              ref={phoneRef}
              id="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="(555) 123-4567"
              aria-invalid={Boolean(phoneError)}
              aria-describedby={phoneError ? "phone-error" : undefined}
              value={phone}
              onChange={(e) => {
                setPhone(formatPhone(e.target.value));
                if (phoneError) setPhoneError(null);
              }}
              className="h-12 w-full bg-transparent text-[16px] tabular-nums outline-none placeholder:text-zinc-400"
            />
          </div>
          {phoneError && (
            <p id="phone-error" role="alert" data-testid="phone-error" className="mt-1.5 text-[13px] font-medium text-red-600">
              {phoneError}
            </p>
          )}
          {whatsapp && <WhatsAppOptIn wa={whatsapp} on={useWa} onChange={toggleWa} />}
        </section>

        <section className="mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <p className="text-[15px] font-semibold">Pay with your card</p>
          <div data-testid="payment-card" className="mt-3 flex items-center gap-3 rounded-xl border border-zinc-200 px-3 py-3">
            <VisaMark />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">Visa •••• 4242</p>
              <p className="text-[13px] text-zinc-500">Your personal card</p>
            </div>
            <span className="flex h-5 w-5 items-center justify-center rounded-full text-[11px] text-white" style={{ background: store.color }}>
              ✓
            </span>
          </div>
          <p className="mt-2.5 text-[13px] leading-snug text-zinc-500">You pay with your own card. If it was for work, Exreim pays you back in seconds.</p>
        </section>

        <section className="mt-3 space-y-1.5 rounded-2xl bg-white p-4 text-[15px] shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <Row label="Subtotal" value={usd(subtotal)} />
          <Row label="Tax" value={usd(tax)} />
          {tip > 0 && <Row label="Tip" value={usd(tip)} />}
          <div className="!mt-3 flex justify-between border-t border-zinc-100 pt-3 text-[17px] font-bold">
            <span>Total</span>
            <span className="tabular-nums">{usd(total)}</span>
          </div>
        </section>

        {status.kind === "error" && (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-[14px] text-red-700">
            {status.message}
          </div>
        )}

        <p className="mt-6 text-center text-[11px] text-zinc-400">Demo store · no real purchase · reimbursements by Exreim</p>
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto max-w-md px-4 py-3">
          <button
            data-testid="place-order"
            onClick={pay}
            disabled={status.kind === "paying"}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-full text-[17px] font-semibold text-white transition active:scale-[0.99] disabled:opacity-80"
            style={{ background: store.color, boxShadow: `0 6px 16px ${store.color}40` }}
          >
            {status.kind === "paying" ? (
              <>
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                Processing…
              </>
            ) : (
              <>Pay {usd(total)} · Visa •••• 4242</>
            )}
          </button>
          <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-zinc-400">
            <LockIcon /> Secure checkout
          </p>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ store, children }: { store: Store; children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-[#f4f4f5] text-zinc-900 antialiased" style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}>
      <header className="sticky top-0 z-10 text-white shadow-sm" style={{ background: store.color }}>
        <div className="mx-auto flex h-14 max-w-md items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/95 text-[20px] shadow-sm" aria-hidden>
              {store.emoji}
            </span>
            <div className="min-w-0 leading-tight">
              <p data-testid="store-name" className="truncate text-[17px] font-extrabold tracking-tight">
                {store.name}
              </p>
              <p className="truncate text-[11px] font-medium uppercase tracking-[0.12em] opacity-80">{store.tagline}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-[13px] font-medium opacity-95">
            <LockIcon /> Secure
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}

type Tone = "paid" | "wait" | "no";

function describe(ev: Ev, total: number, phone: string, wa: boolean): { tone: Tone; title: string; body: string } {
  const o = ev.outcome;
  const cut = o.excluded.map((c) => `${c.item}: ${c.reason}`).join(" · ");
  switch (o.kind) {
    case "paid":
      return { tone: "paid", title: `Paid back ${usd(o.paid)} ✓`, body: "Sent to your Visa •••• 4242. Approved in full under company policy." };
    case "partial":
      return { tone: "paid", title: `Paid back ${usd(o.paid)} ✓`, body: `Sent to your Visa •••• 4242. ${usd(Math.max(0, total - o.paid))} wasn't covered by policy.` };
    case "blocked":
      return { tone: "no", title: "Not reimbursed", body: cut || o.reason || "Company policy doesn't cover this purchase. It stays on your card." };
    case "personal":
      return { tone: "no", title: "Marked personal", body: "Nothing to pay back. It stays off the company's books." };
    case "held":
      return { tone: "wait", title: "Held for a quick review", body: o.reason || "Finance will take a look. We'll text you when it's paid." };
    case "texted":
      return { tone: "wait", title: "Was this for work?", body: `We ${wa ? "messaged" : "texted"} ${phone}${wa ? " on WhatsApp" : ""}. Reply Y or N there, or tap below.` };
    default:
      return { tone: "wait", title: "Checking…", body: "Scoring your purchase." };
  }
}

function Success({ store, initial, total, phone, channel, ms }: { store: Store; initial: Ev; total: number; phone: string; channel: Channel; ms: number }) {
  const [ev, setEv] = useState(initial);
  const [replying, setReplying] = useState<"Y" | "N" | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const wa = channel === "whatsapp";
  const settled = SETTLED.has(ev.outcome.kind);

  // the answer can come from WhatsApp, SMS or the buttons below: poll until the charge is settled
  useEffect(() => {
    if (settled) return;
    let alive = true;
    const stopAt = Date.now() + 15 * 60_000;
    const id = setInterval(async () => {
      if (Date.now() > stopAt) return clearInterval(id);
      try {
        const r = await fetch(`/demo/api/state?id=${encodeURIComponent(ev.id)}`, { cache: "no-store" });
        if (!r.ok) return;
        const p = EvReply.safeParse(await r.json());
        if (alive && p.success) setEv(p.data.event);
      } catch {
        /* next tick */
      }
    }, 1500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [ev.id, settled]);

  async function reply(text: "Y" | "N") {
    setReplying(text);
    setReplyError(null);
    try {
      const r = await fetch("/demo/api/reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: ev.id, text }) });
      const p = EvReply.safeParse(await r.json().catch(() => null));
      if (!r.ok || !p.success) throw new Error();
      setEv(p.data.event);
    } catch {
      setReplyError("That didn't go through. Tap again.");
    } finally {
      setReplying(null);
    }
  }

  const o = describe(ev, total, phone, wa);
  const k = ev.outcome.kind;
  const tier = ev.tier;
  const steps = [
    { label: "Charged to your Visa •••• 4242", done: true },
    { label: tier ? (tier === "work" ? "Scored as a work purchase" : `Scored as ${tier}`) : "Scored", done: Boolean(tier) },
    { label: k === "personal" ? "Skipped: you said personal" : "Checked against company policy", done: settled || k === "held" },
    { label: k === "paid" || k === "partial" ? "Paid back to your card" : k === "blocked" || k === "personal" ? "Nothing to pay back" : "Waiting on you", done: settled },
  ];
  const badge = o.tone === "paid" ? "bg-emerald-500" : o.tone === "wait" ? "bg-amber-400" : "bg-zinc-400";
  const dot = o.tone === "paid" ? "bg-emerald-400" : o.tone === "wait" ? "bg-amber-400" : "bg-rose-400";

  return (
    <Shell store={store}>
      <main className="mx-auto flex max-w-md flex-col items-center px-4 pb-16 pt-10 text-center">
        <div className={`flex h-16 w-16 animate-[pop_.4s_ease-out] items-center justify-center rounded-full text-3xl text-white shadow-lg ${badge}`}>
          {o.tone === "paid" ? "✓" : o.tone === "wait" ? "…" : "✕"}
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-tight">Order placed</h1>
        <p className="mt-0.5 text-[14px] text-zinc-500">
          {store.name} · {usd(total)} on Visa •••• 4242
          <br />
          <span data-testid="texted-to">
            {wa ? "Updates on WhatsApp to " : "Texted "}
            <span className="whitespace-nowrap font-medium text-zinc-700">+1 {phone}</span>
          </span>
        </p>

        <section data-testid="reimbursement" data-kind={k} className="mt-7 w-full animate-[rise_.5s_.15s_ease-out_both] overflow-hidden rounded-3xl bg-zinc-950 text-left text-white shadow-xl">
          <div className="p-5">
            <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.14em] text-zinc-400">
              <span className={`h-2 w-2 rounded-full ${dot} ${settled ? "" : "animate-pulse"}`} /> Reimbursement
            </div>
            <p data-testid="outcome-title" className="mt-2 text-[26px] font-semibold leading-tight tracking-tight tabular-nums">
              {o.title}
            </p>
            <p className="mt-1.5 text-[14px] leading-snug text-zinc-400">{o.body}</p>
            {(k === "partial" || k === "blocked") && ev.outcome.excluded.length > 0 && (
              <ul className="mt-3 space-y-1 text-[13px]">
                {ev.outcome.excluded.map((c) => (
                  <li key={`${c.item}-${c.reason}`} className="flex justify-between gap-3 text-zinc-400">
                    <span className="min-w-0">
                      <span className="block truncate">
                        <span className="text-rose-400">−</span> {c.item}
                      </span>
                      <span className="block pl-3 text-[12px] text-zinc-500">{c.reason}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{usd(c.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <ol className="space-y-2.5 border-t border-white/10 px-5 py-4">
            {steps.map((s) => (
              <li key={s.label} className="flex items-center gap-3 text-[14px]">
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${s.done ? "bg-emerald-500 text-white" : "border border-dashed border-zinc-600 text-zinc-500"}`}>{s.done ? "✓" : ""}</span>
                <span className={s.done ? "text-zinc-100" : "text-zinc-500"}>{s.label}</span>
              </li>
            ))}
          </ol>
          <p className="border-t border-white/10 px-5 py-3 text-[12px] text-zinc-500">Decided in {ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`}, before you left the checkout.</p>
        </section>

        {k === "texted" && (
          <div data-testid="text-reply" className="mt-4 w-full rounded-2xl bg-white p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
            <p className="text-[12px] font-medium uppercase tracking-[0.12em] text-zinc-400">{wa ? "WhatsApp" : "Text message"} to +1 {phone}</p>
            <p className="mt-2 inline-block max-w-[90%] rounded-2xl rounded-bl-sm bg-zinc-100 px-3 py-2 text-[15px] leading-snug text-zinc-800">
              You spent {usd(total)} at {store.name}. Work expense? Reply Y or N
            </p>
            <p className="mt-3 text-[13px] text-zinc-500">Reply in {wa ? "WhatsApp" : "your texts"}, or answer here:</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button data-testid="reply-y" disabled={!!replying} onClick={() => reply("Y")} className="h-12 rounded-full bg-emerald-500 text-[16px] font-semibold text-white disabled:opacity-60">
                {replying === "Y" ? "Sending…" : "Y · work"}
              </button>
              <button data-testid="reply-n" disabled={!!replying} onClick={() => reply("N")} className="h-12 rounded-full bg-zinc-200 text-[16px] font-semibold text-zinc-800 disabled:opacity-60">
                {replying === "N" ? "Sending…" : "N · personal"}
              </button>
            </div>
            {replyError && (
              <p role="alert" className="mt-2 text-[13px] font-medium text-red-600">
                {replyError}
              </p>
            )}
          </div>
        )}

        <div className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <span className="text-2xl" aria-hidden>
            {wa ? <WaIcon /> : "💬"}
          </span>
          <p className="text-[14px] leading-snug text-zinc-700">
            We {wa ? "messaged" : "texted"} <span className="whitespace-nowrap font-medium">+1 {phone}</span>
            {wa ? " on WhatsApp" : ""} with the details. This screen updates on its own.
          </p>
        </div>
        <button onClick={() => window.location.reload()} className="mt-6 text-[14px] font-medium" style={{ color: store.color }}>
          Start a new order
        </button>
      </main>
      <style>{`@keyframes pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.08)}100%{transform:scale(1);opacity:1}}@keyframes rise{0%{transform:translateY(10px);opacity:0}100%{transform:none;opacity:1}}`}</style>
    </Shell>
  );
}

function WhatsAppOptIn({ wa, on, onChange }: { wa: WhatsApp; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="mt-3 rounded-xl border border-zinc-200 p-3">
      <label className="flex cursor-pointer items-center gap-3">
        <input data-testid="wa-toggle" type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-[#25D366]" />
        <span className="flex-1">
          <span className="block text-[15px] font-medium">Get updates on WhatsApp</span>
          <span className="block text-[13px] text-zinc-500">Instead of SMS. Works on any number.</span>
        </span>
        <WaIcon />
      </label>
      {on && (
        <div data-testid="wa-join" className="mt-3 border-t border-zinc-100 pt-3">
          <p className="text-[13px] leading-snug text-zinc-600">
            <b>Step 1:</b> join our WhatsApp sandbox (one tap, then hit send). <b>Step 2:</b> come back and pay.
          </p>
          <a
            data-testid="wa-join-link"
            href={wa.joinUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 flex h-12 items-center justify-center gap-2 rounded-full bg-[#25D366] text-[16px] font-semibold text-white active:scale-[0.99]"
          >
            <WaIcon white /> Join on WhatsApp
          </a>
          <div className="mt-3 flex items-center gap-3">
            <svg viewBox={`0 0 ${wa.qr.size} ${wa.qr.size}`} className="h-24 w-24 shrink-0 rounded-lg border border-zinc-200" shapeRendering="crispEdges" role="img" aria-label="QR code to join on WhatsApp">
              <rect width={wa.qr.size} height={wa.qr.size} fill="#fff" />
              <path d={wa.qr.d} fill="#09090b" />
            </svg>
            <p className="text-[12px] leading-snug text-zinc-500">
              On a laptop? Scan this with your phone. Or message <span className="whitespace-nowrap font-medium text-zinc-700">{wa.number}</span> on WhatsApp with{" "}
              <span className="whitespace-nowrap rounded bg-zinc-100 px-1 font-mono text-zinc-700">join {wa.code}</span>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function VisaMark() {
  return (
    <div className="flex h-8 w-12 shrink-0 items-center justify-center rounded-md bg-[#1a1f71] text-[13px] font-black italic tracking-tight text-white" aria-label="Visa">
      VISA
    </div>
  );
}

function WaIcon({ white = false }: { white?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden fill={white ? "#fff" : "#25D366"}>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z" />
    </svg>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-zinc-600">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
