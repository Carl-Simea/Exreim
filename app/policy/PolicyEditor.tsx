"use client";

import { useMemo, useState, useTransition } from "react";
import { evaluate as checkPolicy } from "@/lib/policy/engine";
import type { LineItem, PolicyRules, Transaction } from "@/lib/policy/types";
import type { StoredPolicy } from "@/lib/policy/store";
import { recompilePolicy } from "./actions";

type Sample = { label: string; tx: Transaction; items: LineItem[] };

const SAMPLES: Sample[] = [
  {
    label: "Team dinner",
    tx: { amount: 54, merchant: "Joe's Grill" },
    items: [
      { name: "Burger", quantity: 1, price: 18 },
      { name: "Salmon", quantity: 1, price: 20 },
      { name: "Beer", quantity: 2, price: 12 },
      { name: "Ginger Ale", quantity: 1, price: 4 },
    ],
  },
  {
    label: "Hotel night",
    tx: { amount: 312, merchant: "Hilton Garden Inn", nights: 1 },
    items: [{ name: "King room, 1 night", quantity: 1, price: 312 }],
  },
  {
    label: "CVS supplies",
    tx: { amount: 34.51, merchant: "CVS Pharmacy" },
    items: [
      { name: "Toilet Paper 12pk", quantity: 1, price: 14.2 },
      { name: "Hand Soap", quantity: 2, price: 8.98 },
      { name: "Printer Paper", quantity: 1, price: 8.99 },
    ],
  },
];

const usd = (n: number) => `$${n.toFixed(2)}`;
const limitLabel: Record<string, string> = { per_day: "/ day", per_transaction: "/ purchase", per_night: "/ night" };

export default function PolicyEditor({ initial }: { initial: StoredPolicy }) {
  const [text, setText] = useState(initial.text);
  const [policy, setPolicy] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();
  const [sampleIdx, setSampleIdx] = useState(0);

  const dirty = text.trim() !== policy.text.trim();

  function recompile() {
    startTransition(async () => {
      try {
        const res = await recompilePolicy(text);
        setPolicy(res);
        setError(res.error);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Recompile failed");
      }
    });
  }

  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900">
      <div className="mx-auto max-w-5xl px-5 py-10 sm:py-14">
        <header className="mb-8">
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-600">Instant reimbursement</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Expense policy</h1>
          <p className="mt-2 text-zinc-500">Write it like you&apos;d say it. We turn it into rules every card swipe is checked against.</p>
        </header>

        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          {/* editor */}
          <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <label htmlFor="policy" className="text-sm font-medium text-zinc-700">Policy</label>
            <textarea
              id="policy"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              className="mt-2 w-full resize-y rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-[15px] leading-relaxed outline-none focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10"
              placeholder="Meals $75/day, no alcohol, hotels under $250, supplies under $100"
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <SourceChip source={policy.source} pending={pending} />
              <button
                onClick={recompile}
                disabled={pending}
                className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-60"
              >
                {pending && <Spinner />}
                {pending ? "Compiling…" : dirty ? "Recompile policy" : "Recompile"}
              </button>
            </div>
            {error && policy.source === "fallback" && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Couldn&apos;t compile with Gemini, using default rules. ({error})
              </p>
            )}

            <h2 className="mt-7 text-sm font-medium text-zinc-700">Compiled rules</h2>
            <RulesView rules={policy.rules} />
          </section>

          {/* try it */}
          <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-medium text-zinc-700">Try it</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {SAMPLES.map((s, i) => (
                <button
                  key={s.label}
                  onClick={() => setSampleIdx(i)}
                  className={`rounded-full px-3 py-1.5 text-sm transition ${
                    i === sampleIdx ? "bg-emerald-600 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <TryIt sample={SAMPLES[sampleIdx]} rules={policy.rules} />
          </section>
        </div>
      </div>
    </main>
  );
}

function TryIt({ sample, rules }: { sample: Sample; rules: PolicyRules }) {
  const result = useMemo(() => checkPolicy(sample.tx, sample.items, rules), [sample, rules]);
  const excludedNames = new Set(result.excluded.map((e) => e.item));
  const full = result.approvedAmount >= sample.tx.amount;

  return (
    <div className="mt-4">
      <div className="rounded-xl border border-dashed border-zinc-300 p-4 font-mono text-sm">
        <div className="mb-2 flex justify-between font-semibold">
          <span>{sample.tx.merchant}</span>
          <span className="text-xs font-normal text-zinc-400">{result.category ?? "uncategorized"}</span>
        </div>
        {sample.items.map((li) => {
          const label = li.quantity > 1 ? `${li.quantity}× ${li.name}` : li.name;
          const out = excludedNames.has(label);
          return (
            <div key={label} className={`flex justify-between py-0.5 ${out ? "text-red-500 line-through" : ""}`}>
              <span>{label}</span>
              <span>{usd(li.price)}</span>
            </div>
          );
        })}
        <div className="mt-2 flex justify-between border-t border-zinc-200 pt-2 font-semibold">
          <span>Total charged</span>
          <span>{usd(sample.tx.amount)}</span>
        </div>
      </div>

      <div className={`mt-4 rounded-xl p-4 ${full ? "bg-emerald-50" : "bg-amber-50"}`}>
        <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Reimbursed instantly</p>
        <p className={`mt-1 text-3xl font-semibold tabular-nums ${full ? "text-emerald-700" : "text-amber-700"}`}>
          {usd(result.approvedAmount)}
          <span className="ml-2 text-base font-normal text-zinc-400">of {usd(sample.tx.amount)}</span>
        </p>
        {result.excluded.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-zinc-700">
            {result.excluded.map((e) => (
              <li key={e.item} className="flex gap-2">
                <span className="text-red-500">✕</span>
                <span>
                  <b className="font-medium">{e.item}</b> excluded: {e.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function RulesView({ rules }: { rules: PolicyRules }) {
  return (
    <div className="mt-2 space-y-2">
      {rules.categories.map((c) => (
        <div key={c.name} className="flex items-center justify-between rounded-xl bg-zinc-50 px-4 py-3">
          <div>
            <p className="font-medium capitalize">{c.name}</p>
            <p className="mt-0.5 line-clamp-1 text-xs text-zinc-400">{c.keywords.slice(0, 8).join(", ")}</p>
          </div>
          <p className="shrink-0 text-right font-semibold tabular-nums">
            {c.limit == null ? "No cap" : usd(c.limit)}
            {c.limit != null && <span className="ml-1 text-xs font-normal text-zinc-400">{limitLabel[c.limitType]}</span>}
          </p>
        </div>
      ))}
      {rules.exclusions.map((x) => (
        <div key={x.label} className="flex items-center justify-between rounded-xl bg-red-50 px-4 py-3">
          <div>
            <p className="font-medium capitalize text-red-700">No {x.label}</p>
            <p className="mt-0.5 line-clamp-1 text-xs text-red-400">{x.keywords.slice(0, 8).join(", ")}</p>
          </div>
          <p className="text-xs font-semibold uppercase text-red-600">Excluded</p>
        </div>
      ))}
    </div>
  );
}

function SourceChip({ source, pending }: { source: StoredPolicy["source"]; pending: boolean }) {
  if (pending) return <span className="text-xs text-zinc-400">Asking Gemini…</span>;
  const map = {
    gemini: ["bg-emerald-50 text-emerald-700", "Compiled by Gemini"],
    fallback: ["bg-amber-50 text-amber-700", "Default rules (fallback)"],
    default: ["bg-zinc-100 text-zinc-600", "Default rules"],
  } as const;
  const [cls, label] = map[source];
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}>{label}</span>;
}

function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />;
}
