"use client";

import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Ticker } from "@/app/components/ui";
import { usd } from "@/lib/format";
import { checkReceipt, readReceipt, sampleReceipt, sendReceipt, type Check, type Draft } from "./actions";

type Category = "restaurant" | "rideshare" | "office_supplies" | "hotel" | "other";
const CATEGORIES: { id: Category; label: string }[] = [
  { id: "restaurant", label: "Meals" },
  { id: "rideshare", label: "Rides" },
  { id: "office_supplies", label: "Supplies" },
  { id: "hotel", label: "Hotel" },
  { id: "other", label: "Other" },
];

function guessCategory(text: string): Category {
  const t = text.toLowerCase();
  if (/(taxi|cab|uber|lyft|ride|parking|metro|subway)/.test(t)) return "rideshare";
  if (/(hotel|inn|motel|lodg|suite)/.test(t)) return "hotel";
  if (/(paper|marker|pen|staple|office|printer|ink|toner|supplies|pharmacy)/.test(t)) return "office_supplies";
  if (/(grill|bar|cafe|café|coffee|diner|restaurant|pizza|burger|sandwich|salad|pasta|rigatoni|lunch|dinner|bistro|kitchen|tacos|sushi)/.test(t)) return "restaurant";
  return "other";
}

type Line = { key: string; name: string; price: string };
type Verdict = { tone: "paid" | "cut" | "held"; reason: string };
type Sent = Awaited<ReturnType<typeof sendReceipt>>;

const newKey = () => Math.random().toString(36).slice(2, 10);
const money = (s: string) => {
  const n = Number(s.replace(/[^0-9.,]/g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const fmt = (n: number) => (n ? n.toFixed(2) : "");

const TONE = {
  paid: { dot: "bg-emerald-400", text: "text-emerald-300", label: "Covered" },
  cut: { dot: "bg-rose-400", text: "text-rose-300", label: "Not covered" },
  held: { dot: "bg-amber-300", text: "text-amber-200", label: "Needs a look" },
} as const;

function verdictFor(name: string, check: Check | null): Verdict | null {
  if (!check || !name.trim()) return null;
  const ex = check.excluded.find((e) => e.item.trim().toLowerCase() === name.trim().toLowerCase());
  if (ex) return { tone: "cut", reason: ex.reason };
  if (check.status === "rejected" && check.approved === 0) return { tone: "cut", reason: check.message };
  if (check.status === "flagged") return { tone: "held", reason: check.flags[0] ?? "a manager takes a closer look" };
  return { tone: "paid", reason: check.category ? `${check.category}, within policy` : "within policy" };
}

const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2);
const REMEMBER = "exreim.employee";

export default function CashReceipt({ employees, initialEmployee }: { employees: { id: string; name: string }[]; initialEmployee: string | null }) {
  const [emp, setEmp] = useState(initialEmployee ?? "");
  const [step, setStep] = useState<"who" | "start" | "reading" | "edit" | "sent">(initialEmployee ? "start" : "who");
  const [photo, setPhoto] = useState<string | null>(null);
  const [scanId, setScanId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [merchant, setMerchant] = useState("");
  const [category, setCategory] = useState<Category>("restaurant");
  const [lines, setLines] = useState<Line[]>([]);
  const [tax, setTax] = useState("");
  const [tip, setTip] = useState("");
  const [printed, setPrinted] = useState<number | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [requestId, setRequestId] = useState(() => `web_${crypto.randomUUID()}`);
  const fileInput = useRef<HTMLInputElement>(null);

  // the person is chosen before the receipt: from the dashboard link, or remembered from last time
  useEffect(() => {
    if (initialEmployee) {
      try { localStorage.setItem(REMEMBER, initialEmployee); } catch {}
      return;
    }
    let saved: string | null = null;
    try { saved = localStorage.getItem(REMEMBER); } catch {}
    if (saved && employees.some((e) => e.id === saved)) {
      setEmp(saved);
      setStep("start");
    }
  }, [initialEmployee, employees]);

  const choose = (id: string) => {
    setEmp(id);
    try { localStorage.setItem(REMEMBER, id); } catch {}
    const url = new URL(window.location.href);
    url.searchParams.set("emp", id);
    window.history.replaceState(null, "", url);
    setStep("start");
  };
  const asked = useRef(0);

  const items = useMemo(() => lines.map((l) => ({ name: l.name.trim(), price: money(l.price) })).filter((l) => l.name && l.price > 0), [lines]);
  const total = Math.round((items.reduce((s, i) => s + i.price, 0) + money(tax) + money(tip)) * 100) / 100;
  const incomplete = lines.some((l) => (l.name.trim() === "") !== (money(l.price) === 0));
  const matchesPrinted = printed != null && Math.abs(printed - total) < 0.01;

  // re-check against the policy whenever the receipt changes
  useEffect(() => {
    if (step !== "edit") return;
    const n = ++asked.current;
    setChecking(true);
    const t = setTimeout(async () => {
      const r = await checkReceipt({ employeeId: emp, merchant, category, items, tax: money(tax), tip: money(tip) }).catch(() => null);
      if (n !== asked.current) return;
      setChecking(false);
      if (r && !("error" in r)) setCheck(r);
    }, 350);
    return () => clearTimeout(t);
  }, [step, emp, merchant, category, items, tax, tip]);

  const load = (d: Draft) => {
    setScanId(d.scanId);
    setMerchant(d.merchant);
    setCategory(guessCategory(`${d.merchant} ${d.items.map((i) => i.name).join(" ")}`));
    setLines(d.items.length ? d.items.map((i) => ({ key: newKey(), name: i.name, price: fmt(i.price) })) : [{ key: newKey(), name: "", price: "" }]);
    setTax(fmt(d.tax));
    setTip(fmt(d.tip));
    setPrinted(d.total);
    setNote(d.note ?? (d.source === "sample" ? "Sample receipt: a client dinner. Try deleting a line or adding a beer." : null));
    setCheck(null);
    setStep("edit");
  };

  const onPhoto = async (file: File) => {
    setError(null);
    if (photo) URL.revokeObjectURL(photo);
    setPhoto(URL.createObjectURL(file));
    setStep("reading");
    const fd = new FormData();
    fd.set("employeeId", emp);
    fd.set("file", file);
    const r = await readReceipt(fd).catch(() => ({ error: "Couldn't upload that photo. Try again." }));
    if ("error" in r) {
      setError(r.error);
      load({ scanId: null, source: "mock", merchant: "", items: [], tax: 0, tip: 0, total: null });
      setNote(null);
      return;
    }
    load(r);
  };

  const byHand = () => {
    setError(null);
    setPhoto(null);
    load({ scanId: null, source: "mock", merchant: "", items: [], tax: 0, tip: 0, total: null });
    setNote(null);
  };

  const sample = async () => {
    setError(null);
    setPhoto("/policy/receipt/sample.svg?sample=dinner");
    load(await sampleReceipt());
  };

  const send = async () => {
    setSending(true);
    setSendError(null);
    const r = await sendReceipt({ requestId, scanId, employeeId: emp, merchant, category, items, tax: money(tax), tip: money(tip) }).catch(() => null);
    setSending(false);
    if (!r) return setSendError("Couldn't send it. Check your connection and try again.");
    if (!r.ok) return setSendError(r.error);
    setSent(r);
    setStep("sent");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const restart = () => {
    if (photo?.startsWith("blob:")) URL.revokeObjectURL(photo);
    setPhoto(null);
    setSent(null);
    setCheck(null);
    setLines([]);
    setError(null);
    setNote(null);
    setRequestId(`web_${crypto.randomUUID()}`);
    setStep("start");
  };

  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const lineNames = new Set(items.map((i) => i.name.toLowerCase()));
  const limits = (check?.excluded ?? []).filter((e) => e.amount > 0 && !lineNames.has(e.item.trim().toLowerCase()));
  const cut = check ? Math.max(0, Math.round((check.total - check.approved) * 100) / 100) : 0;
  const who = employees.find((e) => e.id === emp)?.name ?? "";

  return (
    <MotionConfig reducedMotion="user">
      <main className="mx-auto min-h-[100dvh] max-w-5xl px-4 pb-40 pt-6 sm:px-6 sm:pt-10">
        <Link href={emp ? `/?tab=employee&emp=${emp}` : "/"} className="text-[15px] text-sky-400 hover:text-sky-300">
          ‹ Dashboard
        </Link>
        <h1 className="mt-3 text-[34px] font-bold leading-tight tracking-tight">Cash receipt</h1>
        <p className="mt-1.5 max-w-xl text-[17px] leading-snug text-zinc-400">
          Paid in cash? Add the receipt. Every line is checked against the company policy, then a manager signs off.
        </p>

        {step !== "who" && who && (
          <div className="mt-6 flex items-center gap-3 rounded-full bg-zinc-900 py-1.5 pl-1.5 pr-4 sm:w-fit">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-zinc-600 text-[12px] font-semibold text-white">{initials(who)}</span>
            <span className="flex-1 text-[15px] text-zinc-200">{who}</span>
            {(step === "start" || step === "edit") && (
              <button onClick={() => setStep("who")} className="ml-2 text-[14px] text-sky-400 hover:text-sky-300">
                Not you?
              </button>
            )}
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void onPhoto(f);
          }}
        />

        <AnimatePresence mode="wait" initial={false}>
          {step === "who" && (
            <motion.section key="who" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-8 max-w-md">
              <h2 className="text-[22px] font-semibold tracking-tight">Who are you?</h2>
              <p className="mt-1 text-[15px] text-zinc-400">The receipt goes on your account.</p>
              <ul className="mt-5 overflow-hidden rounded-[22px] bg-zinc-900">
                {employees.map((e) => (
                  <li key={e.id} className="border-t border-white/[0.06] first:border-t-0">
                    <button onClick={() => choose(e.id)} className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-white/[0.04]">
                      <span className="grid h-10 w-10 place-items-center rounded-full bg-zinc-600 text-[14px] font-semibold text-white">{initials(e.name)}</span>
                      <span className="flex-1 text-[17px] text-zinc-100">{e.name}</span>
                      <svg aria-hidden viewBox="0 0 8 14" className="h-3 w-2 text-zinc-600" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                        <path d="M1 1l6 6-6 6" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 px-1 text-[13px] text-zinc-500">Demo: no password. In production you are already signed in.</p>
            </motion.section>
          )}

          {step === "start" && (
            <motion.section key="start" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-6">
              <button
                onClick={() => fileInput.current?.click()}
                className="group flex w-full flex-col items-center justify-center gap-3 rounded-[28px] border border-dashed border-zinc-700 bg-zinc-950 px-6 py-14 text-center transition hover:border-zinc-500 hover:bg-zinc-900/60"
              >
                <span className="grid h-16 w-16 place-items-center rounded-full bg-sky-500/15 text-sky-300 transition group-hover:scale-105">
                  <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.2-1.8A1.5 1.5 0 0 1 10.55 3.5h2.9a1.5 1.5 0 0 1 1.25.7L15.9 6h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
                    <circle cx="12" cy="12.5" r="3.5" />
                  </svg>
                </span>
                <span className="text-[20px] font-semibold">Photograph the receipt</span>
                <span className="max-w-xs text-[15px] text-zinc-400">We read the merchant, every line, tax and tip. You can fix anything before it&apos;s sent.</span>
              </button>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button onClick={byHand} className="h-12 rounded-2xl bg-zinc-900 text-[15px] font-medium text-zinc-200 transition hover:bg-zinc-800">
                  Enter by hand
                </button>
                <button onClick={() => void sample()} className="h-12 rounded-2xl bg-zinc-900 text-[15px] font-medium text-zinc-200 transition hover:bg-zinc-800">
                  Try a sample receipt
                </button>
              </div>
              {error && <p className="mt-3 text-[14px] text-rose-300">{error}</p>}
            </motion.section>
          )}

          {step === "reading" && (
            <motion.section key="reading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-6 flex flex-col items-center">
              <div className="relative w-full max-w-xs overflow-hidden rounded-[24px] bg-zinc-900">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {photo && <img src={photo} alt="Your receipt" className="block max-h-[420px] w-full object-cover opacity-70" />}
                <motion.div
                  className="absolute inset-x-0 h-16 bg-gradient-to-b from-transparent via-sky-400/40 to-transparent"
                  initial={{ top: "-15%" }}
                  animate={{ top: "100%" }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                />
              </div>
              <p className="mt-4 text-[17px] text-zinc-300">Reading the receipt…</p>
            </motion.section>
          )}

          {step === "edit" && (
            <motion.section key="edit" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-6 grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
              <div className="hidden lg:block lg:sticky lg:top-6">
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo} alt="Your receipt" className="w-full rounded-[22px] bg-white object-contain" />
                ) : (
                  <div className="grid aspect-[3/4] place-items-center rounded-[22px] border border-dashed border-zinc-800 p-6 text-center text-[14px] text-zinc-500">No photo. Typed by hand.</div>
                )}
                <button onClick={() => fileInput.current?.click()} className="mt-3 w-full text-center text-[15px] text-sky-400 hover:text-sky-300">
                  {photo ? "Retake photo" : "Add a photo"}
                </button>
              </div>

              <div className="min-w-0 space-y-5">
                {photo && (
                  <div className="flex items-center gap-3 lg:hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo} alt="Your receipt" className="h-16 w-12 rounded-lg bg-white object-cover" />
                    <span className="flex-1 text-[15px] text-zinc-400">Receipt photo</span>
                    <button onClick={() => fileInput.current?.click()} className="text-[15px] text-sky-400">
                      Retake
                    </button>
                  </div>
                )}
                {(note || error) && (
                  <p className={`rounded-2xl px-4 py-3 text-[14px] leading-snug ${error ? "bg-rose-500/10 text-rose-200" : "bg-sky-500/10 text-sky-200"}`}>{error ?? note}</p>
                )}

                <div className="rounded-[22px] bg-zinc-900 p-4">
                  <label className="block text-[13px] text-zinc-500" htmlFor="merchant">
                    Where
                  </label>
                  <input
                    id="merchant"
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value)}
                    placeholder="Merchant name"
                    className="mt-1 w-full bg-transparent text-[22px] font-semibold outline-none placeholder:text-zinc-600"
                  />
                  <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Category">
                    {CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        role="radio"
                        aria-checked={category === c.id}
                        onClick={() => setCategory(c.id)}
                        className={`rounded-full px-3.5 py-1.5 text-[14px] transition ${category === c.id ? "bg-sky-500 text-white" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"}`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-hidden rounded-[22px] bg-zinc-900">
                  <div className="flex items-baseline justify-between px-4 pb-1 pt-3.5">
                    <h2 className="text-[13px] text-zinc-500">Items</h2>
                    <span className="text-[13px] text-zinc-500">{checking ? "Checking policy…" : check ? "Checked against policy" : ""}</span>
                  </div>
                  <ul>
                    <AnimatePresence initial={false}>
                      {lines.map((l) => {
                        const v = verdictFor(l.name, money(l.price) > 0 ? check : null);
                        return (
                          <motion.li
                            key={l.key}
                            layout="position"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="border-t border-white/[0.06] first:border-t-0"
                          >
                            <div className="flex items-center gap-2.5 px-4 py-3 sm:gap-3">
                              <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full transition-colors ${v ? TONE[v.tone].dot : "bg-zinc-700"}`} />
                              <div className="min-w-0 flex-1">
                                <input
                                  value={l.name}
                                  onChange={(e) => setLine(l.key, { name: e.target.value })}
                                  placeholder="Item"
                                  aria-label="Item name"
                                  className="w-full bg-transparent text-[17px] outline-none placeholder:text-zinc-600"
                                />
                                {v && (
                                  <p className={`text-[13px] leading-snug ${TONE[v.tone].text}`}>
                                    {TONE[v.tone].label}: {v.reason}
                                  </p>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center text-[17px] tabular-nums">
                                <span className="text-zinc-500">$</span>
                                <input
                                  value={l.price}
                                  onChange={(e) => setLine(l.key, { price: e.target.value.replace(/[^0-9.,]/g, "") })}
                                  onBlur={() => setLine(l.key, { price: fmt(money(l.price)) })}
                                  inputMode="decimal"
                                  placeholder="0.00"
                                  aria-label="Price"
                                  className="w-[4.25rem] bg-transparent text-right outline-none placeholder:text-zinc-600 sm:w-20"
                                />
                              </div>
                              <button
                                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                                aria-label={`Remove ${l.name || "line"}`}
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200"
                              >
                                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
                                  <path d="M4 4l8 8M12 4l-8 8" />
                                </svg>
                              </button>
                            </div>
                          </motion.li>
                        );
                      })}
                    </AnimatePresence>
                  </ul>
                  <button
                    onClick={() => setLines((ls) => [...ls, { key: newKey(), name: "", price: "" }])}
                    className="flex w-full items-center gap-3 border-t border-white/[0.06] px-4 py-3.5 text-left text-[17px] text-sky-400 transition hover:bg-white/[0.03]"
                  >
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-sky-500 text-[15px] leading-none text-white">+</span>
                    Add item
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {limits.length > 0 && (
                    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-[22px] bg-rose-500/[0.07] p-4">
                      <h2 className="text-[13px] text-rose-300/80">Policy limits</h2>
                      <ul className="mt-1.5 space-y-2">
                        {limits.map((e) => (
                          <li key={e.item} className="flex items-start justify-between gap-3 text-[15px]">
                            <span className="min-w-0 text-rose-100">
                              {e.item}
                              <span className="block text-[13px] text-rose-300/80">{e.reason}</span>
                            </span>
                            <span className="shrink-0 tabular-nums text-rose-200">−{usd(e.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="divide-y divide-white/[0.06] rounded-[22px] bg-zinc-900">
                  {(
                    [
                      ["Tax", tax, setTax],
                      ["Tip", tip, setTip],
                    ] as const
                  ).map(([label, value, set]) => (
                    <label key={label} className="flex items-center justify-between px-4 py-3 text-[17px]">
                      <span className="text-zinc-300">{label}</span>
                      <span className="flex items-center tabular-nums">
                        <span className="text-zinc-500">$</span>
                        <input
                          value={value}
                          onChange={(e) => set(e.target.value.replace(/[^0-9.,]/g, ""))}
                          onBlur={() => set(fmt(money(value)))}
                          inputMode="decimal"
                          placeholder="0.00"
                          className="w-20 bg-transparent text-right outline-none placeholder:text-zinc-600"
                        />
                      </span>
                    </label>
                  ))}
                  <div className="flex items-center justify-between px-4 py-3 text-[17px] font-semibold">
                    <span>Total</span>
                    <span className="tabular-nums">{usd(total)}</span>
                  </div>
                </div>
                {printed != null && (
                  <p className={`px-1 text-[13px] ${matchesPrinted ? "text-emerald-300" : "text-amber-200"}`}>
                    {matchesPrinted ? "Matches the total printed on the receipt." : `The receipt says ${usd(printed)}. Check the lines.`}
                  </p>
                )}
              </div>
            </motion.section>
          )}

          {step === "sent" && sent?.ok && (
            <motion.section key="sent" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="mx-auto mt-8 max-w-lg">
              <div className="rounded-[28px] bg-zinc-900 p-6 text-center">
                <span className={`mx-auto grid h-16 w-16 place-items-center rounded-full ${sent.approved > 0 ? "bg-sky-500/15 text-sky-300" : "bg-rose-500/15 text-rose-300"}`}>
                  {sent.approved > 0 ? (
                    <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
                      <path d="M7 7l10 10M17 7L7 17" />
                    </svg>
                  )}
                </span>
                <p className="mt-4 text-[15px] text-zinc-400">
                  {sent.status === "duplicate" ? "Already sent" : sent.approved > 0 ? "Sent to a manager" : "Not reimbursable"}
                </p>
                <p className="mt-1 text-[44px] font-semibold leading-none tracking-tight tabular-nums">
                  <Ticker value={sent.approved} />
                </p>
                <p className="mt-2 text-[15px] text-zinc-400">
                  of {usd(sent.total)} at {merchant || "this purchase"}
                  {sent.approved > 0 ? `, for ${who.split(" ")[0]}` : ""}
                </p>
                {!!sent.excluded?.length && (
                  <ul className="mt-5 space-y-1.5 text-left">
                    {sent.excluded.map((e) => (
                      <li key={e.item} className="flex items-start justify-between gap-3 rounded-2xl bg-rose-500/[0.08] px-3.5 py-2.5 text-[14px]">
                        <span className="min-w-0 text-rose-200">
                          {e.item}
                          <span className="block text-[13px] text-rose-300/70">{e.reason}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-rose-200">−{usd(e.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-5 text-[13px] leading-snug text-zinc-500">
                  Cash can&apos;t be matched to a card charge, so a manager approves it. The policy already decided the amount.
                </p>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Link href="/?tab=approvals" className="grid h-12 place-items-center rounded-full bg-zinc-800 text-[15px] font-semibold text-zinc-100 transition hover:bg-zinc-700">
                  Open approvals
                </Link>
                <button onClick={restart} className="h-12 rounded-full bg-sky-500 text-[15px] font-semibold text-white transition hover:brightness-110">
                  Add another
                </button>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {step === "edit" && (
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-black/80 backdrop-blur-xl">
            <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3.5 sm:px-6">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-zinc-500">Policy covers</p>
                <p className="flex items-baseline gap-2">
                  <span className="text-[24px] font-semibold tabular-nums text-emerald-300">{usd(check?.approved ?? 0)}</span>
                  {cut > 0 && <span className="whitespace-nowrap text-[14px] tabular-nums text-rose-300">−{usd(cut)}<span className="hidden sm:inline"> not covered</span></span>}
                </p>
              </div>
              <button
                onClick={() => void send()}
                disabled={sending || checking || !items.length || incomplete}
                className="h-12 shrink-0 rounded-full bg-sky-500 px-6 text-[16px] font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
              >
                {sending ? "Sending…" : "Send for approval"}
              </button>
            </div>
            {sendError && <p className="mx-auto max-w-5xl px-4 pb-3 text-[13px] text-rose-300 sm:px-6">{sendError}</p>}
          </div>
        )}
      </main>
    </MotionConfig>
  );
}
