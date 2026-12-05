"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Card, PoweredBy, Ticker } from "@/app/components/ui";
import { usd } from "@/lib/format";
import type { SampleName } from "@/lib/policy/receipt-sample";
import { chargeLevelCuts, itemVerdicts, type ItemVerdict } from "@/lib/policy/verdicts";
import { scanReceipt, scanSample, type ScanResult } from "./actions";

const sampleSrc = (name: SampleName) => `/policy/receipt/sample.svg?sample=${name}`;

export type SampleOption = { name: SampleName; label: string; size: { width: number; height: number } };

const TONE: Record<ItemVerdict["verdict"], { box: string; chip: string; dot: string; text: string; label: string }> = {
  approved: { box: "ring-emerald-400/90 bg-emerald-400/[0.10]", chip: "bg-emerald-500 text-emerald-950", dot: "bg-emerald-400", text: "text-emerald-300", label: "Paid" },
  excluded: { box: "ring-rose-500/90 bg-rose-500/[0.12]", chip: "bg-rose-500 text-white", dot: "bg-rose-400", text: "text-rose-300", label: "Cut" },
  held: { box: "ring-amber-400/90 bg-amber-400/[0.12]", chip: "bg-amber-400 text-amber-950", dot: "bg-amber-300", text: "text-amber-200", label: "Held" },
};

export default function ReceiptLab({ initial, samples, live }: { initial: ScanResult; samples: SampleOption[]; live: { gemini: boolean; archil: boolean } }) {
  const [scan, setScan] = useState<ScanResult>(initial);
  const [sample, setSample] = useState<SampleName>(initial.sample ?? "cvs");
  const sizeOf = (name: SampleName) => samples.find((s) => s.name === name)?.size ?? samples[0].size;
  const [src, setSrc] = useState(sampleSrc(sample));
  const [aspect, setAspect] = useState(() => sizeOf(sample).width / sizeOf(sample).height);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [run, setRun] = useState(0); // replays the scan animation
  const input = useRef<HTMLInputElement>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(() => () => void (objectUrl.current && URL.revokeObjectURL(objectUrl.current)), []);

  const verdicts = itemVerdicts(scan.receipt.items, scan.result);
  const cuts = chargeLevelCuts(scan.receipt.items, scan.result);
  const paid = scan.result.status === "flagged" || scan.result.status === "rejected" ? 0 : scan.result.approvedAmount;

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    const url = URL.createObjectURL(file);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await scanReceipt(fd);
      if ("error" in res) {
        setError(res.error);
        URL.revokeObjectURL(url);
        return;
      }
      if (res.source === "gemini") {
        // size the frame to the photo before boxes are drawn, so they land on the right lines
        const ratio = await new Promise<number>((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img.naturalWidth / img.naturalHeight || 0.6);
          img.onerror = () => resolve(0.6);
          img.src = url;
        });
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = url;
        setAspect(ratio);
        setSrc(url);
      } else {
        URL.revokeObjectURL(url);
        const name = res.sample ?? "cvs";
        setSample(name);
        setSrc(sampleSrc(name));
        setAspect(sizeOf(name).width / sizeOf(name).height);
      }
      setScan(res);
      setRun((n) => n + 1);
    } catch {
      setError("Upload failed. Try a smaller photo.");
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };

  const loadSample = async (name: SampleName) => {
    setBusy(true);
    setError(null);
    try {
      setScan(await scanSample(name));
      setSample(name);
      setSrc(sampleSrc(name));
      setAspect(sizeOf(name).width / sizeOf(name).height);
      setRun((n) => n + 1);
      const url = new URL(window.location.href);
      url.searchParams.set("sample", name);
      window.history.replaceState(null, "", url);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-5 pb-28 pt-10 sm:px-8 sm:pt-14">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          <Link href="/policy" className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90 hover:text-emerald-300">
            ← Policy
          </Link>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-[34px]">Receipt vision</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
            Gemini reads every line and where it sits on the photo. The policy engine decides each one: green is paid, red is cut, with the reason right on the receipt.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PoweredBy by="Gemini" mock={!live.gemini} />
          <PoweredBy by="Archil" mock={!live.archil} />
        </div>
      </header>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* the receipt */}
        <div className="min-w-0">
          <div className="relative mx-auto w-full max-w-[460px] overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl shadow-black/50 ring-1 ring-white/[0.06]" style={{ aspectRatio: aspect }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- blob: URLs and an SVG route, next/image adds nothing here */}
            <img src={src} alt={`${scan.receipt.merchant} receipt`} className="absolute inset-0 h-full w-full object-contain" />
            <AnimatePresence>
              <motion.div key={`scan-${run}`} className="pointer-events-none absolute inset-x-0 h-24 bg-gradient-to-b from-transparent via-emerald-300/25 to-transparent" initial={{ top: "-15%" }} animate={{ top: "110%" }} transition={{ duration: 1.1, ease: "easeInOut" }} />
            </AnimatePresence>
            {verdicts.map((v, i) => {
              if (!v.box) return null;
              const [y0, x0, y1, x1] = v.box;
              const tone = TONE[v.verdict];
              const on = hover === v.index;
              return (
                <motion.div
                  key={`${run}-${v.index}`}
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.25 + i * 0.12, duration: 0.3 }}
                  onMouseEnter={() => setHover(v.index)}
                  onMouseLeave={() => setHover(null)}
                  className={`absolute rounded-[5px] ring-2 transition-shadow ${tone.box} ${on ? "shadow-[0_0_0_4px_rgba(255,255,255,0.12)]" : ""}`}
                  style={{ top: `${y0 / 10}%`, left: `${x0 / 10}%`, width: `${(x1 - x0) / 10}%`, height: `${(y1 - y0) / 10}%` }}
                />
              );
            })}
            {/* reasons on their own layer so the next line's box never covers them */}
            {verdicts.map((v, i) => {
              if (!v.box || v.verdict === "approved") return null;
              const [, , y1, x1] = v.box;
              return (
                <motion.span
                  key={`chip-${run}-${v.index}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4 + i * 0.12 }}
                  className={`pointer-events-none absolute z-10 max-w-[70%] -translate-y-1/2 truncate rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-lg shadow-black/30 ${TONE[v.verdict].chip}`}
                  style={{ top: `${y1 / 10}%`, right: `${(1000 - x1) / 10 + 1}%` }}
                >
                  {v.reason}
                </motion.span>
              );
            })}
            {busy && (
              <div className="absolute inset-0 grid place-items-center bg-black/50 backdrop-blur-[2px]">
                <p className="flex items-center gap-2 text-[13px] text-zinc-100">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> Reading receipt…
                </p>
              </div>
            )}
          </div>

          <div className="mx-auto mt-4 flex max-w-[460px] flex-wrap items-center justify-center gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = "";
              }}
            />
            <button onClick={() => input.current?.click()} disabled={busy} className="h-11 rounded-xl bg-emerald-400 px-5 text-[14px] font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:opacity-60">
              Scan a receipt
            </button>
            {scan.source === "gemini" && (
              <button onClick={() => loadSample(sample)} disabled={busy} className="h-11 rounded-xl px-4 text-[14px] text-zinc-300 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.04]">
                Back to sample
              </button>
            )}
          </div>
          <div className="mx-auto mt-3 flex max-w-[460px] items-center justify-center gap-2 text-[12px]">
            <span className="text-zinc-500">Samples</span>
            <div className="inline-flex rounded-lg p-0.5 ring-1 ring-inset ring-white/10">
              {samples.map((s) => {
                const on = scan.source === "sample" && sample === s.name;
                return (
                  <button
                    key={s.name}
                    onClick={() => loadSample(s.name)}
                    disabled={busy || on}
                    aria-pressed={on}
                    className={`h-8 rounded-md px-3 transition ${on ? "bg-white/[0.08] text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
          {error && <p className="mt-3 text-center text-[13px] text-rose-300">{error}</p>}
          {scan.note && <p className="mx-auto mt-3 max-w-[460px] text-center text-[12px] text-amber-200/80">{scan.note}</p>}
        </div>

        {/* the decision */}
        <div className="min-w-0 space-y-4">
          <Card className="p-5">
            <p className="text-[12px] text-zinc-500">
              {scan.receipt.merchant} · {scan.source === "sample" ? "sample receipt" : "your receipt"}
            </p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-4xl font-semibold tracking-tight text-zinc-50 tabular-nums">
                <Ticker value={paid} />
              </span>
              <span className="text-[14px] text-zinc-500 tabular-nums">of {usd(scan.result.amount)} reimbursed</span>
            </div>
            <p className="mt-1.5 text-[13px] text-zinc-400 first-letter:uppercase">{scan.result.reason}</p>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="divide-y divide-white/[0.05]">
              {verdicts.map((v, i) => {
                const tone = TONE[v.verdict];
                return (
                  <motion.div
                    key={`${run}-${v.index}`}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.25 + i * 0.12 }}
                    onMouseEnter={() => setHover(v.index)}
                    onMouseLeave={() => setHover(null)}
                    className={`flex items-start justify-between gap-4 px-4 py-3 transition-colors ${hover === v.index ? "bg-white/[0.03]" : ""}`}
                  >
                    <div className="min-w-0">
                      <p className={`truncate text-[14px] ${v.verdict === "excluded" ? "text-zinc-400 line-through decoration-rose-400/60" : "text-zinc-100"}`}>{v.label}</p>
                      <p className={`mt-0.5 flex items-center gap-1.5 text-[12px] ${tone.text}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
                        {tone.label} · {v.reason}
                      </p>
                    </div>
                    <span className="shrink-0 text-[14px] tabular-nums text-zinc-300">{usd(v.price)}</span>
                  </motion.div>
                );
              })}
              {cuts.map((c) => (
                <div key={`${c.item}-${c.reason}`} className="flex items-start justify-between gap-4 px-4 py-3">
                  <p className="text-[12px] text-rose-300">
                    − {c.item} · {c.reason}
                  </p>
                  <span className="shrink-0 text-[13px] tabular-nums text-zinc-400">{usd(c.amount)}</span>
                </div>
              ))}
              <div className="space-y-1 bg-white/[0.015] px-4 py-3 text-[13px]">
                {scan.receipt.subtotal != null && <Row k="Subtotal" v={usd(scan.receipt.subtotal)} />}
                {scan.receipt.tax != null && <Row k="Tax" v={usd(scan.receipt.tax)} />}
                {scan.receipt.tip != null && <Row k="Tip" v={usd(scan.receipt.tip)} />}
                <Row k="Charged" v={usd(scan.result.amount)} strong />
                <Row k="Reimbursed" v={usd(paid)} strong accent />
                <p className="pt-1 text-[11px] text-zinc-500">Tax and tip are split across lines in proportion, so cut lines take their share with them.</p>
              </div>
            </div>
          </Card>

          {scan.result.flags.length > 0 && (
            <Card className="p-4">
              {scan.result.flags.map((f) => (
                <p key={f} className="text-[13px] text-amber-200/90">
                  ⏸ {f}
                </p>
              ))}
            </Card>
          )}

          <div className="space-y-1 text-[12px] text-zinc-500">
            {scan.warnings.map((w) => (
              <p key={w}>⚠ {w}</p>
            ))}
            {scan.storage && (
              <p>
                Photo stored {scan.storage.provider === "archil" ? "on Archil" : "(mock storage)"} at <span className="font-mono text-zinc-400">{scan.storage.key}</span>
              </p>
            )}
            {scan.decisionId && (
              <Link href={`/backtest/decisions?id=${scan.decisionId}`} className="text-sky-300 hover:text-sky-200">
                Decision snapshotted · open in time machine →
              </Link>
            )}
            <p>Read in {scan.ms}ms. Vision only reads lines and positions. Every dollar is decided by the policy engine.</p>
          </div>
        </div>
      </div>
    </main>
  );
}

function Row({ k, v, strong, accent }: { k: string; v: string; strong?: boolean; accent?: boolean }) {
  return (
    <p className={`flex justify-between ${strong ? "font-medium text-zinc-100" : "text-zinc-400"}`}>
      <span>{k}</span>
      <span className={`tabular-nums ${accent ? "text-emerald-300" : ""}`}>{v}</span>
    </p>
  );
}
