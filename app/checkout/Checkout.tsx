"use client";

import { useEffect, useMemo, useState } from "react";

/**
 * Demo checkout opened from a QR code. "Pay" POSTs to /api/charge (built by agent C):
 *
 * {
 *   phone: "+15551234567",          // E.164
 *   merchant: "CVS Pharmacy",
 *   category: "pharmacy",
 *   amount: 33.66,                   // dollars, tax included
 *   amountCents: 3366,
 *   subtotal: 31.68,
 *   tax: 1.98,
 *   items: [{ name, quantity, price }] // price = line total in dollars (same shape as lib/policy LineItem)
 * }
 */

const MERCHANT = "CVS Pharmacy";
const TAX_RATE = 0.0625;

type Item = { id: string; name: string; detail: string; price: number; emoji: string; tint: string };

const ITEMS: Item[] = [
  { id: "tp", name: "Ultra Soft Toilet Paper", detail: "12 Mega Rolls", price: 14.2, emoji: "🧻", tint: "bg-sky-50" },
  { id: "soap", name: "Foaming Hand Soap", detail: "2 pack · 7.5 fl oz", price: 6.49, emoji: "🧼", tint: "bg-emerald-50" },
  { id: "paper", name: "Copy Paper, 8.5 x 11", detail: "500 sheets", price: 10.99, emoji: "📄", tint: "bg-amber-50" },
];

const round = (n: number) => Math.round(n * 100) / 100;
const usd = (n: number) => `$${n.toFixed(2)}`;

function formatPhone(raw: string) {
  const d = raw.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
const digits = (p: string) => p.replace(/\D/g, "");

type Status = { kind: "idle" } | { kind: "paying" } | { kind: "done"; order: string; total: number } | { kind: "error"; message: string };

export default function Checkout() {
  const [phone, setPhone] = useState("");
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    const saved = localStorage.getItem("checkout_phone");
    if (saved) setPhone(formatPhone(saved));
  }, []);

  const { subtotal, tax, total } = useMemo(() => {
    const subtotal = round(ITEMS.reduce((s, i) => s + i.price, 0));
    const tax = round(subtotal * TAX_RATE);
    return { subtotal, tax, total: round(subtotal + tax) };
  }, []);

  const phoneValid = digits(phone).length === 10;
  const showPhoneError = touched && !phoneValid;

  async function pay() {
    setTouched(true);
    if (!phoneValid) {
      const el = document.getElementById("phone");
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    if (status.kind === "paying") return;
    setStatus({ kind: "paying" });
    localStorage.setItem("checkout_phone", digits(phone));

    try {
      const res = await fetch("/api/charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: `+1${digits(phone)}`,
          merchant: MERCHANT,
          category: "pharmacy",
          amount: total,
          amountCents: Math.round(total * 100),
          subtotal,
          tax,
          items: ITEMS.map((i) => ({ name: `${i.name} (${i.detail})`, quantity: 1, price: i.price })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Payment didn't go through. Try again.");
      const order = String(data?.orderId ?? data?.id ?? Math.floor(100000 + Math.random() * 900000));
      setStatus({ kind: "done", order: order.slice(-6).toUpperCase(), total });
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message : "Something went wrong." });
    }
  }

  if (status.kind === "done") return <Success order={status.order} total={status.total} phone={phone} />;

  return (
    <div className="min-h-[100dvh] bg-[#f4f4f5] text-zinc-900 antialiased" style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}>
      <Header />

      <main className="mx-auto max-w-md px-4 pb-40 pt-4">
        <div className="flex items-baseline justify-between px-1">
          <h1 className="text-[22px] font-bold tracking-tight">Checkout</h1>
          <span className="text-sm text-zinc-500">{ITEMS.length} items</span>
        </div>

        <section className="mt-3 overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <div className="flex items-center gap-2 border-b border-zinc-100 px-4 py-3 text-sm">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span className="font-medium">Ready in 1 hour</span>
            <span className="text-zinc-400">· Store pickup</span>
          </div>
          <ul className="divide-y divide-zinc-100">
            {ITEMS.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3.5">
                <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-3xl ${i.tint}`}>{i.emoji}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium leading-tight">{i.name}</p>
                  <p className="mt-0.5 text-[13px] text-zinc-500">{i.detail}</p>
                  <p className="mt-0.5 text-[13px] text-zinc-400">Qty 1</p>
                </div>
                <p className="text-[15px] font-semibold tabular-nums">{usd(i.price)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <label htmlFor="phone" className="text-[15px] font-semibold">Mobile number</label>
          <p className="mt-0.5 text-[13px] text-zinc-500">We&apos;ll text your receipt and order updates.</p>
          <div
            className={`mt-3 flex items-center rounded-xl border bg-white px-3 transition focus-within:ring-4 ${
              showPhoneError ? "border-red-500 focus-within:ring-red-500/10" : "border-zinc-300 focus-within:border-zinc-900 focus-within:ring-zinc-900/5"
            }`}
          >
            <span className="flex shrink-0 select-none items-center gap-1 whitespace-nowrap border-r border-zinc-200 pr-2.5 mr-2.5 text-[16px] text-zinc-600"><span aria-hidden>🇺🇸</span>+1</span>
            <input
              id="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="(555) 123-4567"
              value={phone}
              onChange={(e) => setPhone(formatPhone(e.target.value))}
              onBlur={() => setTouched(true)}
              className="h-12 w-full bg-transparent text-[16px] tabular-nums outline-none placeholder:text-zinc-400"
            />
          </div>
          {showPhoneError && <p className="mt-1.5 text-[13px] text-red-600">Enter a 10-digit mobile number.</p>}
        </section>

        <section className="mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <p className="text-[15px] font-semibold">Payment</p>
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-zinc-200 px-3 py-3">
            <div className="flex h-8 w-12 items-center justify-center rounded-md bg-gradient-to-br from-zinc-800 to-zinc-600 text-[9px] font-bold tracking-wider text-white">CORP</div>
            <div className="flex-1">
              <p className="text-[15px] font-medium">Company card</p>
              <p className="text-[13px] text-zinc-500 tabular-nums">•••• 4242</p>
            </div>
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#cc0000] text-[11px] text-white">✓</span>
          </div>
        </section>

        <section className="mt-3 space-y-1.5 rounded-2xl bg-white p-4 text-[15px] shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <Row label="Subtotal" value={usd(subtotal)} />
          <Row label="Estimated tax" value={usd(tax)} />
          <Row label="Pickup" value="FREE" valueClass="text-emerald-600 font-medium" />
          <div className="!mt-3 flex justify-between border-t border-zinc-100 pt-3 text-[17px] font-bold">
            <span>Total</span>
            <span className="tabular-nums">{usd(total)}</span>
          </div>
        </section>

        {status.kind === "error" && (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-[14px] text-red-700">{status.message}</div>
        )}

        <p className="mt-6 text-center text-[11px] text-zinc-400">Demo checkout · no real purchase</p>
      </main>

      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto max-w-md px-4 py-3">
          <button
            onClick={pay}
            disabled={status.kind === "paying"}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#cc0000] text-[17px] font-semibold text-white shadow-[0_6px_16px_rgba(204,0,0,0.25)] transition active:scale-[0.99] active:bg-[#b30000] disabled:opacity-80"
          >
            {status.kind === "paying" ? (
              <>
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                Processing…
              </>
            ) : (
              <>Place order · {usd(total)}</>
            )}
          </button>
          <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-zinc-400">
            <LockIcon /> Secure checkout
          </p>
        </div>
      </div>
    </div>
  );
}

function Header() {
  return (
    <header className="sticky top-0 z-10 bg-[#cc0000] text-white shadow-sm">
      <div className="mx-auto flex h-14 max-w-md items-center justify-between px-4">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[24px] font-black italic tracking-tight">CVS</span>
          <span className="text-[15px] font-semibold lowercase tracking-tight opacity-95">pharmacy</span>
        </div>
        <div className="flex items-center gap-1.5 text-[13px] font-medium opacity-95">
          <LockIcon /> Secure
        </div>
      </div>
    </header>
  );
}

function Success({ order, total, phone }: { order: string; total: number; phone: string }) {
  return (
    <div className="min-h-[100dvh] bg-[#f4f4f5] text-zinc-900 antialiased" style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}>
      <Header />
      <main className="mx-auto flex max-w-md flex-col items-center px-6 pt-16 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500 text-4xl text-white shadow-[0_10px_30px_rgba(16,185,129,0.35)] animate-[pop_.4s_ease-out]">✓</div>
        <h1 className="mt-6 text-[26px] font-bold tracking-tight">Order placed</h1>
        <p className="mt-1 text-zinc-500">Order #{order}</p>

        <div className="mt-8 w-full rounded-2xl bg-white p-5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
          <div className="flex justify-between text-[15px]">
            <span className="text-zinc-500">Charged to Company card</span>
            <span className="font-semibold tabular-nums">{usd(total)}</span>
          </div>
          <div className="mt-2 flex justify-between text-[15px]">
            <span className="text-zinc-500">Receipt sent to</span>
            <span className="font-medium tabular-nums">{phone}</span>
          </div>
        </div>

        <div className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-zinc-900 p-4 text-left text-white">
          <span className="text-2xl">💬</span>
          <p className="text-[14px] leading-snug">Check your texts. Your reimbursement is being reviewed against company policy right now.</p>
        </div>
      </main>
      <style>{`@keyframes pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.08)}100%{transform:scale(1);opacity:1}}`}</style>
    </div>
  );
}

function Row({ label, value, valueClass = "" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-zinc-600">{label}</span>
      <span className={`tabular-nums ${valueClass}`}>{value}</span>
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
