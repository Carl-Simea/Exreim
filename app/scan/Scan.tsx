"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import * as z from "zod/mini";
import { PoweredBy } from "@/app/components/ui";
import { usd } from "@/lib/format";

const Line = z.object({ name: z.string(), price: z.number(), covered: z.boolean(), held: z.boolean(), reason: z.string() });
const Reply = z.union([
  z.object({
    ok: z.literal(true),
    receipt: z.object({ merchant: z.string(), date: z.nullable(z.string()), total: z.number() }),
    lines: z.array(Line),
    approved: z.number(),
    status: z.string(),
    reason: z.string(),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
type Ok = Extract<z.infer<typeof Reply>, { ok: true }>;
type State = { kind: "idle" } | { kind: "reading" } | { kind: "done"; data: Ok } | { kind: "error"; message: string };

const CLIENT_TIMEOUT_MS = 15000;
const MAX_SIDE = 1600;
const FAIL = "Couldn't read that, try again.";

/** Phone photos are 3-8 MB; shrink to a JPEG the server (and Gemini) take quickly. Falls back to the original. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

export default function Scan() {
  const [photo, setPhoto] = useState<string | null>(null);
  const [state, setState] = useState<State>({ kind: "idle" });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setPhoto(URL.createObjectURL(file));
    setState({ kind: "reading" });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CLIENT_TIMEOUT_MS);
    try {
      const body = new FormData();
      const img = await shrink(file);
      body.append("image", img, "receipt.jpg");
      const res = await fetch("/api/scan", { method: "POST", body, signal: ctl.signal });
      const parsed = Reply.safeParse(await res.json());
      if (!parsed.success) setState({ kind: "error", message: FAIL });
      else if (!parsed.data.ok) setState({ kind: "error", message: parsed.data.error });
      else setState({ kind: "done", data: parsed.data });
    } catch {
      setState({ kind: "error", message: FAIL });
    } finally {
      clearTimeout(timer);
      if (input.current) input.current.value = "";
    }
  }

  const reading = state.kind === "reading";
  return (
    <div className="min-h-dvh bg-[#050506] text-zinc-100">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(52,211,153,0.08),transparent_60%)]" />
      <main className="relative mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 pb-16 pt-10 sm:px-8">
        <header>
          <p className="text-xs uppercase tracking-[0.2em] text-emerald-400">Exreim</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">What does policy cover?</h1>
          <p className="mt-2 text-zinc-400">Snap a receipt. Every line gets checked against the company policy.</p>
        </header>

        <label className={`flex cursor-pointer items-center justify-center gap-3 rounded-2xl bg-emerald-400 px-6 py-5 text-lg font-semibold text-emerald-950 shadow-[0_0_60px_rgba(52,211,153,0.25)] transition active:scale-[0.98] ${reading ? "pointer-events-none opacity-60" : ""}`}>
          <span aria-hidden>📷</span>
          {reading ? "Reading…" : state.kind === "idle" ? "Scan a receipt" : "Scan another"}
          <input ref={input} type="file" accept="image/*" capture="environment" className="sr-only" disabled={reading} onChange={(e) => void onPick(e.target.files?.[0])} />
        </label>

        <AnimatePresence mode="wait">
          {state.kind === "error" && (
            <motion.div key="err" role="alert" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-2xl bg-rose-500/10 px-5 py-4 text-rose-200 ring-1 ring-inset ring-rose-400/30">
              {state.message}
            </motion.div>
          )}
        </AnimatePresence>

        {photo && (
          <section className="grid gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="relative overflow-hidden rounded-2xl bg-white/[0.03] ring-1 ring-inset ring-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img src={photo} alt="Your receipt" className="max-h-[60vh] w-full object-contain md:max-h-[75vh]" />
              {reading && <motion.div className="absolute inset-x-0 h-1 bg-emerald-400/80 shadow-[0_0_24px_rgba(52,211,153,0.9)]" animate={{ top: ["0%", "100%", "0%"] }} transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }} />}
            </div>
            <div className="min-w-0">
              {reading && <Skeleton />}
              {state.kind === "done" && <Results data={state.data} />}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-3" aria-label="Reading receipt">
      {[0, 1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-white/[0.04]" />)}
    </div>
  );
}

function Results({ data }: { data: Ok }) {
  const cut = Math.max(0, Math.round((data.receipt.total - data.approved) * 100) / 100);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xl font-semibold">{data.receipt.merchant}</p>
          {data.receipt.date && <p className="text-sm text-zinc-500">{new Date(`${data.receipt.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>}
        </div>
        <PoweredBy by="Gemini" />
      </div>

      <ul className="flex flex-col gap-2">
        {data.lines.map((l, i) => (
          <motion.li
            key={`${l.name}-${i}`}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.08 }}
            className={`flex items-center gap-3 rounded-xl px-4 py-3 ring-1 ring-inset ${l.covered ? "bg-emerald-400/[0.06] ring-emerald-400/20" : l.held ? "bg-amber-400/[0.06] ring-amber-400/20" : "bg-rose-500/[0.07] ring-rose-400/25"}`}
          >
            <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold ${l.covered ? "bg-emerald-400 text-emerald-950" : l.held ? "bg-amber-400 text-amber-950" : "bg-rose-500 text-white"}`}>
              {l.covered ? "✓" : l.held ? "!" : "✕"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate">{l.name}</p>
              {!l.covered && <p className={`text-sm first-letter:uppercase ${l.held ? "text-amber-300" : "text-rose-300"}`}>{l.reason}</p>}
            </div>
            <span className={`shrink-0 tabular-nums ${l.covered ? "text-zinc-200" : "text-zinc-500 line-through"}`}>{usd(l.price)}</span>
          </motion.li>
        ))}
      </ul>

      <div className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-inset ring-white/10">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-zinc-400">Approved</span>
          <span className="text-3xl font-semibold tabular-nums text-emerald-300">{usd(data.approved)}</span>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-3 text-sm">
          <span className="text-zinc-500">Receipt total</span>
          <span className="tabular-nums text-zinc-300">{usd(data.receipt.total)}</span>
        </div>
        {cut > 0 && <p className="mt-3 text-sm text-zinc-400">{usd(cut)} not covered. {data.reason}</p>}
        {cut === 0 && data.status === "flagged" && <p className="mt-3 text-sm text-amber-300">{data.reason}</p>}
      </div>
    </motion.div>
  );
}
