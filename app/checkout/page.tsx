import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { usd } from "@/lib/format";
import { STORES, totals } from "@/app/demo/_lib/stores";

export const metadata: Metadata = { title: "Demo stores · Exreim" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f4f4f5" };

/** Pick a store. Each one shows a different outcome. */
export default function StorePicker() {
  return (
    <main className="min-h-[100dvh] bg-[#f4f4f5] px-4 py-10 text-zinc-900" style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }}>
      <div className="mx-auto max-w-md">
        <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-emerald-600">Exreim demo</p>
        <h1 className="mt-1 text-[26px] font-bold tracking-tight">Pick a store</h1>
        <p className="mt-1 text-[14px] text-zinc-500">Pay with your own card. Watch what gets paid back.</p>
        <ul className="mt-6 space-y-3">
          {STORES.map((s) => (
            <li key={s.slug}>
              <Link href={`/checkout/${s.slug}`} className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition active:scale-[0.99]">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-2xl text-white" style={{ background: s.color }}>
                  {s.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold">{s.name}</span>
                  <span className="block truncate text-[13px] text-zinc-500">{s.hint}</span>
                </span>
                <span className="shrink-0 text-[15px] font-semibold tabular-nums">{usd(totals(s).total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
