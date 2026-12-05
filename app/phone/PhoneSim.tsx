"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Msg = { to: string; from: string; body: string; direction: "in" | "out"; createdAt: string };
type Person = { label: string; name: string; phone: string };

const POLL_MS = 2000;
const QUESTION = /reply y or n|y\/n/i;

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "+15555550101" -> "(555) 555-0101" */
function prettyPhone(p: string) {
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}

export default function PhoneSim({
  simOn,
  appNumber,
  employee,
  manager,
}: {
  simOn: boolean;
  appNumber: string;
  employee: Person;
  manager: Person | null;
}) {
  const [demo, setDemo] = useState<{ busy: boolean; note: string | null; error: boolean }>({ busy: false, note: null, error: false });

  async function runDemoCharge(kind: "dinner" | "hotel") {
    setDemo({ busy: true, note: null, error: false });
    try {
      const res = await fetch("/api/sim/demo-charge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setDemo({ busy: false, note: j.error ?? `failed (${res.status})`, error: true });
      const tier = j.score?.tier ?? "?";
      const what = `$${Number(j.transaction?.amount ?? 0).toFixed(2)} at ${j.transaction?.merchant} scored ${tier}`;
      setDemo({
        busy: false,
        error: false,
        note:
          j.action === "texted"
            ? `${what}. Maya got the Y/N text.`
            : j.outcome === "needs_approval"
              ? `${what}, but it's over the $100 auto-pay limit. The manager got the approve Y/N text.`
              : `${what} (${j.action}${j.outcome ? `, ${j.outcome}` : ""}).`,
      });
    } catch (e) {
      setDemo({ busy: false, note: String(e), error: true });
    }
  }

  async function resetDemo() {
    setDemo({ busy: true, note: null, error: false });
    try {
      const res = await fetch("/api/sim/reset", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      setDemo({
        busy: false,
        error: !res.ok,
        note: res.ok ? `Reset: removed ${j.demoCharges} demo charge(s) and cleared both phones.` : (j.error ?? `failed (${res.status})`),
      });
    } catch (e) {
      setDemo({ busy: false, note: String(e), error: true });
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">Simulated texts</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-zinc-50">Phones</h1>
          <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-zinc-400">
            Every text the agent would send through Twilio lands here instead. Replies run the same code as the real SMS webhook.
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex gap-2">
          <button
            onClick={resetDemo}
            disabled={!simOn || demo.busy}
            title="Remove the demo charges and clear both phones"
            className="h-10 rounded-xl px-4 text-[14px] font-medium text-zinc-300 ring-1 ring-inset ring-white/10 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Reset demo
          </button>
          <button
            onClick={() => void runDemoCharge("hotel")}
            disabled={!simOn || demo.busy}
            title="$250 at Hilton Chicago during Maya's trip: over the $100 auto-pay limit, so the manager is asked"
            className="h-10 rounded-xl bg-sky-500 px-5 text-[14px] font-semibold text-sky-950 shadow-[0_0_0_1px_rgba(14,165,233,0.4),0_8px_24px_-8px_rgba(14,165,233,0.6)] transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            $250 hotel charge
          </button>
          <button
            onClick={() => void runDemoCharge("dinner")}
            disabled={!simOn || demo.busy}
            title="$54 at Joe's Tavern during Maya's client dinner: Maya is asked Y/N"
            className="h-10 rounded-xl bg-emerald-500 px-5 text-[14px] font-semibold text-emerald-950 shadow-[0_0_0_1px_rgba(16,185,129,0.4),0_8px_24px_-8px_rgba(16,185,129,0.6)] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {demo.busy ? "Working…" : "Run demo charge"}
          </button>
          </div>
          <p className="text-[12px] text-zinc-500">
            <span className="text-emerald-400/80">Demo charge</span>: $54 dinner, Maya answers ·{" "}
            <span className="text-sky-400/80">Hotel</span>: $250, the manager approves
          </p>
        </div>
      </header>

      {!simOn && (
        <p className="mt-6 rounded-xl bg-amber-500/10 px-4 py-3 text-[14px] text-amber-200 ring-1 ring-inset ring-amber-500/30">
          Sim mode is off. Set <code className="font-mono">SMS_MODE=sim</code> in <code className="font-mono">.env.local</code> and restart the
          server.
        </p>
      )}
      {demo.note && (
        <p
          className={`mt-6 rounded-xl px-4 py-3 text-[14px] ring-1 ring-inset ${
            demo.error ? "bg-red-500/10 text-red-200 ring-red-500/30" : "bg-emerald-500/10 text-emerald-200 ring-emerald-500/30"
          }`}
        >
          {demo.note}
        </p>
      )}

      <section className="mt-10 flex flex-wrap justify-center gap-10">
        <Phone person={employee} appNumber={appNumber} enabled={simOn} />
        {manager ? (
          <Phone person={manager} appNumber={appNumber} enabled={simOn} />
        ) : (
          <div className="grid h-[680px] w-[330px] place-items-center rounded-[3rem] border border-dashed border-zinc-700 p-8 text-center text-[14px] text-zinc-500">
            Set MANAGER_PHONE in .env.local to show the manager&apos;s phone.
          </div>
        )}
      </section>
    </main>
  );
}

function Phone({ person, appNumber, enabled }: { person: Person; appNumber: string; enabled: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/sim/messages?phone=${encodeURIComponent(person.phone)}`, { cache: "no-store" });
    if (res.ok) setMsgs((await res.json()).messages ?? []);
  }, [person.phone]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const t = setInterval(() => void load().catch(() => {}), POLL_MS);
    return () => clearInterval(t);
  }, [enabled, load]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length]);

  async function send(body: string) {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    // show it right away; the next poll replaces it with the stored copy
    setMsgs((m) => [...m, { to: appNumber, from: person.phone, body: text, direction: "in", createdAt: new Date().toISOString() }]);
    setDraft("");
    try {
      await fetch("/api/sim/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: person.phone, body: text }),
      });
    } finally {
      setSending(false);
      void load();
    }
  }

  const last = msgs.at(-1);
  // the latest question may be a few texts back ("approve? Y/N" is followed by a status text)
  const lastQuestionAt = msgs.findLastIndex((m) => m.direction === "out" && QUESTION.test(m.body));
  const awaitingAnswer = lastQuestionAt >= 0 && !msgs.slice(lastQuestionAt + 1).some((m) => m.direction === "in");
  const approval = awaitingAnswer && /approve/i.test(msgs[lastQuestionAt].body);

  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-[13px] font-medium text-zinc-300">
        {person.label} <span className="font-mono text-zinc-500">{prettyPhone(person.phone)}</span>
      </p>
      {/* frame */}
      <div className="relative h-[680px] w-[330px] rounded-[3rem] bg-zinc-900 p-[11px] shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="relative flex h-full flex-col overflow-hidden rounded-[2.4rem] bg-white text-zinc-900">
          {/* dynamic island */}
          <div className="absolute left-1/2 top-2.5 z-20 h-[26px] w-[96px] -translate-x-1/2 rounded-full bg-black" />
          {/* status bar */}
          <div className="flex h-11 shrink-0 items-end justify-between px-7 pb-1 text-[13px] font-semibold">
            <span>9:41</span>
            <span className="flex items-center gap-1">
              <svg width="17" height="11" viewBox="0 0 17 11" aria-hidden>
                <rect x="0" y="7" width="3" height="4" rx="0.8" fill="currentColor" />
                <rect x="4.5" y="5" width="3" height="6" rx="0.8" fill="currentColor" />
                <rect x="9" y="2.5" width="3" height="8.5" rx="0.8" fill="currentColor" />
                <rect x="13.5" y="0" width="3" height="11" rx="0.8" fill="currentColor" />
              </svg>
              <svg width="25" height="12" viewBox="0 0 25 12" aria-hidden>
                <rect x="0.5" y="0.5" width="21" height="11" rx="3" fill="none" stroke="currentColor" opacity="0.4" />
                <rect x="2" y="2" width="16" height="8" rx="1.8" fill="currentColor" />
                <rect x="22.5" y="4" width="1.5" height="4" rx="0.75" fill="currentColor" opacity="0.4" />
              </svg>
            </span>
          </div>
          {/* contact header */}
          <div className="flex shrink-0 flex-col items-center border-b border-zinc-200/80 bg-zinc-50/90 pb-2 pt-1 backdrop-blur">
            <div className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-b from-zinc-400 to-zinc-500 text-[15px] font-semibold text-white">
              ER
            </div>
            <p className="mt-1 text-[12px] font-medium">Expense Reimbursement</p>
            <p className="text-[10px] text-zinc-500">{prettyPhone(appNumber)}</p>
          </div>
          {/* thread */}
          <div ref={scroller} className="flex-1 space-y-1.5 overflow-y-auto px-3 py-3">
            {msgs.length === 0 && (
              <p className="mt-16 text-center text-[12px] text-zinc-400">{enabled ? "No messages yet" : "Sim mode is off"}</p>
            )}
            {msgs.map((m, i) => {
              const mine = m.direction === "in"; // a reply this phone sent
              const prev = msgs[i - 1];
              const gap = !prev || new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60_000;
              return (
                <div key={`${m.createdAt}-${i}`}>
                  {gap && <p className="py-1.5 text-center text-[10px] font-medium text-zinc-400">Today {clock(m.createdAt)}</p>}
                  <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <p
                      className={`max-w-[78%] whitespace-pre-wrap break-words rounded-[1.15rem] px-3 py-[7px] text-[14px] leading-[1.3] ${
                        mine ? "rounded-br-md bg-[#0a84ff] text-white" : "rounded-bl-md bg-[#e9e9eb] text-zinc-900"
                      }`}
                    >
                      {m.body}
                    </p>
                  </div>
                </div>
              );
            })}
            {last?.direction === "in" && <p className="pr-1 text-right text-[10px] text-zinc-400">Delivered</p>}
          </div>
          {/* quick replies under the latest question */}
          {awaitingAnswer && (
            <div className="flex shrink-0 justify-center gap-2 px-3 pb-2">
              {(["Y", "N"] as const).map((a) => (
                <button
                  key={a}
                  onClick={() => void send(a)}
                  disabled={sending}
                  className={`h-9 min-w-[88px] rounded-full px-4 text-[14px] font-semibold ring-1 ring-inset transition disabled:opacity-40 ${
                    a === "Y" ? "bg-[#0a84ff] text-white ring-[#0a84ff] hover:bg-[#3b9bff]" : "bg-white text-zinc-800 ring-zinc-300 hover:bg-zinc-100"
                  }`}
                >
                  {approval ? (a === "Y" ? "Y · Approve" : "N · Decline") : a === "Y" ? "Y · Work" : "N · Personal"}
                </button>
              ))}
            </div>
          )}
          {/* input bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
            className="flex shrink-0 items-center gap-2 px-3 pb-6 pt-1"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!enabled}
              placeholder="Text Message"
              className="h-9 flex-1 rounded-full border border-zinc-300 bg-white px-4 text-[14px] text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-zinc-400"
            />
            <button
              type="submit"
              disabled={!enabled || !draft.trim() || sending}
              aria-label="Send"
              className="grid h-8 w-8 place-items-center rounded-full bg-[#0a84ff] text-white transition disabled:bg-zinc-300"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                <path d="M7 12V2M7 2L2.5 6.5M7 2l4.5 4.5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </form>
          {/* home indicator */}
          <div className="absolute bottom-2 left-1/2 h-[5px] w-[120px] -translate-x-1/2 rounded-full bg-zinc-900" />
        </div>
      </div>
    </div>
  );
}
