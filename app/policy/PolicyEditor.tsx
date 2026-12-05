"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Card, PoweredBy, TimeAgo } from "@/app/components/ui";
import { lintPolicy } from "@/lib/policy/lint";
import { compileLocally } from "@/lib/policy/local-compile";
import type { StoredPolicy } from "@/lib/policy/store";
import { publishPolicy, refreshRates } from "./actions";
import { RuleCards, type PerDiemView } from "./_components/RuleCards";

const SOURCE: Record<StoredPolicy["source"], string> = {
  gemini: "Compiled by Gemini",
  local: "Compiled locally",
  fallback: "Default rules",
  default: "Default rules",
};
const EPOCH = new Date(0).toISOString();

export default function PolicyEditor({ initial, perDiem: initialPerDiem, geminiLive }: { initial: StoredPolicy; perDiem: PerDiemView; geminiLive: boolean }) {
  const [text, setText] = useState(initial.text);
  const [live, setLive] = useState(initial);
  const [note, setNote] = useState<string | null>(null);
  const [perDiem, setPerDiem] = useState(initialPerDiem);
  const [publishing, startPublish] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const [debounced, setDebounced] = useState(text);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 250);
    return () => clearTimeout(t);
  }, [text]);

  const dirty = text.trim() !== live.text.trim();
  // Instant preview while typing: the deterministic parser runs in the browser (<1ms).
  // Publishing recompiles on the server with Gemini.
  const preview = useMemo(() => {
    if (!dirty) return null;
    const { rules, matched } = compileLocally(debounced);
    return matched > 0 ? { rules, warnings: lintPolicy(debounced, rules) } : null;
  }, [debounced, dirty]);

  const shown = preview ?? { rules: live.rules, warnings: live.warnings };

  function publish() {
    setNote(null);
    startPublish(async () => {
      try {
        const r = await publishPolicy(text);
        setLive(r);
        setText(r.text);
        setNote(
          r.source === "gemini"
            ? `Compiled by Gemini in ${(r.ms / 1000).toFixed(1)}s and published.`
            : `Published with the ${r.source === "local" ? "local parser" : "default rules"}${r.error ? ` (Gemini: ${r.error})` : ""}.`,
        );
      } catch (e) {
        setNote(e instanceof Error ? e.message : "Couldn't publish. Try again.");
      }
    });
  }

  function refresh() {
    startRefresh(async () => {
      try {
        const r = await refreshRates();
        setPerDiem(r);
        if (r.log.length) setNote(r.log.join(" · "));
      } catch {
        setNote("Couldn't refresh per diem rates. Using the last known ones.");
      }
    });
  }

  return (
    <main className="relative mx-auto max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-14">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">Policy</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-[34px]">Expense policy</h1>
          <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-zinc-400">
            Write it the way you&apos;d say it. Every charge is checked against the rules on the right, in code. The model only translates the words.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/policy/receipt" className="rounded-xl px-3.5 py-2 text-sm text-zinc-300 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.04] hover:text-white">
            Scan a receipt
          </Link>
          <Link href="/backtest" className="rounded-xl px-3.5 py-2 text-sm text-zinc-300 ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.04] hover:text-white">
            Backtest last 60 days →
          </Link>
        </div>
      </header>

      <div className="mt-10 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-8">
        {/* English */}
        <div className="lg:sticky lg:top-8 lg:self-start">
          <Card className="p-1.5">
            <div className="flex items-center justify-between px-3.5 pb-1 pt-3">
              <label htmlFor="policy" className="text-[13px] font-medium text-zinc-300">
                In plain English
              </label>
              <span className="text-[11px] text-zinc-500">
                {live.updatedAt === EPOCH ? (
                  "Default policy"
                ) : (
                  <>
                    Published <TimeAgo iso={live.updatedAt} />
                  </>
                )}
              </span>
            </div>
            <textarea
              id="policy"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={12}
              spellCheck={false}
              className="block w-full resize-y rounded-xl bg-transparent px-3.5 py-3 text-[15px] leading-[1.7] text-zinc-100 outline-none placeholder:text-zinc-600"
              placeholder="Meals $75/day, no alcohol, hotels under $250 a night…"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.05] px-3.5 py-3">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 text-[12px] ${dirty ? "text-amber-200" : "text-zinc-500"}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${dirty ? "bg-amber-300" : live.source === "gemini" ? "bg-emerald-400" : "bg-zinc-500"}`} />
                  {dirty ? "Unpublished changes" : SOURCE[live.source]}
                </span>
                <PoweredBy by="Gemini" mock={!geminiLive} />
              </div>
              <button
                onClick={publish}
                disabled={publishing}
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-emerald-400 px-4 text-[13px] font-semibold text-emerald-950 shadow-[0_0_0_1px_rgba(52,211,153,0.4),0_8px_24px_-8px_rgba(52,211,153,0.5)] transition hover:bg-emerald-300 disabled:cursor-wait disabled:opacity-70"
              >
                {publishing && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-950/30 border-t-emerald-950" />}
                {publishing ? "Compiling…" : dirty ? "Compile & publish" : "Recompile"}
              </button>
            </div>
          </Card>

          {note && (
            <motion.p key={note} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 px-1 text-[13px] leading-relaxed text-zinc-400">
              {note}
            </motion.p>
          )}

          <div className="mt-6 grid grid-cols-3 gap-3 px-1 text-[11px] text-zinc-500">
            <Fact label="Rules" value={String(shown.rules.categories.length + shown.rules.exclusions.length + 5)} />
            <Fact label="Warnings" value={String(shown.warnings.length)} tone={shown.warnings.length ? "warn" : "ok"} />
            <Fact label="Decides money" value="Code" />
          </div>
        </div>

        {/* Rules */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[13px] font-medium text-zinc-300">{preview ? "Preview (not published yet)" : "What the agent enforces"}</h2>
            {shown.rules.perDiem && (
              <button onClick={refresh} disabled={refreshing} className="text-[12px] text-zinc-500 transition hover:text-zinc-200 disabled:opacity-50">
                {refreshing ? "Pulling rates…" : "Refresh per diem"}
              </button>
            )}
          </div>
          <RuleCards rules={shown.rules} warnings={shown.warnings} perDiem={perDiem} />
        </div>
      </div>
    </main>
  );
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: "warn" | "ok" }) {
  return (
    <div>
      <p className="uppercase tracking-wider">{label}</p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${tone === "warn" ? "text-amber-200" : tone === "ok" ? "text-emerald-300" : "text-zinc-100"}`}>{value}</p>
    </div>
  );
}
