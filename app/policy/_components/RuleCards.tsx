"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { ReactNode } from "react";
import { Card, PoweredBy, TimeAgo } from "@/app/components/ui";
import { usd } from "@/lib/format";
import { PER_DIEM } from "@/lib/policy/cities";
import type { PolicyWarning } from "@/lib/policy/lint";
import type { CityKey, PerDiemRates, PolicyRules } from "@/lib/policy/types";

const UNIT: Record<string, string> = { per_day: "/ day", per_transaction: "/ purchase", per_night: "/ night" };
const CAT_ICON: Record<string, string> = { meals: "◐", lodging: "▣", transport: "➝", supplies: "▤" };

export type PerDiemView = { rates: PerDiemRates; source: "nimble" | "table"; fetchedAt: string | null; live: boolean };

function WarningRow({ items }: { items: PolicyWarning[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-3 space-y-1.5">
      {items.map((w) => (
        <p key={w.message} className="flex gap-2 rounded-lg bg-amber-300/[0.06] px-2.5 py-1.5 text-[12px] leading-snug text-amber-200/90 ring-1 ring-inset ring-amber-300/15">
          <span aria-hidden className="mt-px text-amber-300">!</span>
          {w.message}
        </p>
      ))}
    </div>
  );
}

function RuleCard({ title, kicker, value, unit, children, warnings = [], tone = "default" }: {
  title: string;
  kicker?: string;
  value?: ReactNode;
  unit?: string;
  children?: ReactNode;
  warnings?: PolicyWarning[];
  tone?: "default" | "deny" | "muted";
}) {
  return (
    <motion.div layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.25 }}>
      <Card className={`p-4 ${tone === "deny" ? "border-rose-400/10" : ""} ${warnings.length ? "border-amber-300/20" : ""}`}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            {kicker && <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">{kicker}</p>}
            <p className={`mt-0.5 text-[15px] font-medium ${tone === "deny" ? "text-rose-200" : tone === "muted" ? "text-zinc-400" : "text-zinc-100"}`}>{title}</p>
          </div>
          {value != null && (
            <p className="shrink-0 text-right">
              <span className="text-lg font-semibold tabular-nums text-zinc-50">{value}</span>
              {unit && <span className="ml-1 text-xs text-zinc-500">{unit}</span>}
            </p>
          )}
        </div>
        {children}
        <WarningRow items={warnings} />
      </Card>
    </motion.div>
  );
}

function Chips({ words, tone = "default" }: { words: string[]; tone?: "default" | "deny" }) {
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {words.map((w) => (
        <span key={w} className={`rounded-md px-1.5 py-0.5 text-[11px] ${tone === "deny" ? "bg-rose-400/[0.07] text-rose-200/80" : "bg-white/[0.04] text-zinc-400"}`}>
          {w}
        </span>
      ))}
    </div>
  );
}

/** The compiled rules as readable cards, with ambiguity warnings pinned to the card they're about. */
export function RuleCards({ rules, warnings, perDiem }: { rules: PolicyRules; warnings: PolicyWarning[]; perDiem?: PerDiemView }) {
  const known = new Set<string>([...rules.categories.map((c) => c.name), "exclusions", "weekend", "tripTotal", "dailyTotal", "receipt", "perDiem", "personalItems"]);
  const forRule = (k: string) => warnings.filter((w) => w.rule === k);
  const general = warnings.filter((w) => !w.rule || !known.has(w.rule));

  return (
    <div className="space-y-3">
      <AnimatePresence initial={false}>
        {general.length > 0 && (
          <motion.div key="general" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <WarningRow items={general} />
          </motion.div>
        )}
      </AnimatePresence>

      <Section label="Limits">
        <AnimatePresence initial={false} mode="popLayout">
          {rules.categories.map((c) => (
            <RuleCard
              key={c.name}
              kicker={`${CAT_ICON[c.name] ?? "•"}  ${c.name}`}
              title={c.limit == null ? "No limit" : `Up to ${usd(c.limit)} ${UNIT[c.limitType].replace("/ ", "per ")}`}
              value={c.limit == null ? "–" : usd(c.limit)}
              unit={c.limit == null ? undefined : UNIT[c.limitType]}
              warnings={forRule(c.name)}
            >
              <p className="mt-2 line-clamp-1 text-[12px] text-zinc-500">
                Matches {c.keywords.slice(0, 6).join(", ")}
                {c.keywords.length > 6 ? ` +${c.keywords.length - 6}` : ""}
              </p>
              {rules.perDiem && c.perDiem && <p className="mt-1 text-[12px] text-emerald-300/80">City per diem replaces this while travelling</p>}
              {c.market && rules.marketCheckPct != null && (
                <p className="mt-1 flex items-center gap-2 text-[12px] text-sky-300/80">
                  Held if more than {rules.marketCheckPct}% over the live {c.market} price <PoweredBy by="Nimble" mock={!perDiem?.live} />
                </p>
              )}
            </RuleCard>
          ))}
        </AnimatePresence>
      </Section>

      <Section label="Totals">
        <div className="grid gap-3 sm:grid-cols-2">
          <RuleCard kicker="Per employee" title="Daily max" value={rules.dailyTotal == null ? "–" : usd(rules.dailyTotal)} unit={rules.dailyTotal == null ? undefined : "/ day"} warnings={forRule("dailyTotal")} tone={rules.dailyTotal == null ? "muted" : "default"} />
          <RuleCard kicker="Per trip" title="Trip max" value={rules.tripTotal == null ? "–" : usd(rules.tripTotal)} warnings={forRule("tripTotal")} tone={rules.tripTotal == null ? "muted" : "default"} />
        </div>
      </Section>

      <Section label="Travel">
        <RuleCard
          kicker="Per diem"
          title={rules.perDiem ? "GSA-style city rates while travelling" : "Off: normal limits apply on trips"}
          warnings={forRule("perDiem")}
          tone={rules.perDiem ? "default" : "muted"}
        >
          {rules.perDiem && <PerDiemTable view={perDiem} />}
        </RuleCard>
      </Section>

      <Section label="Never reimbursed">
        {rules.exclusions.length === 0 ? (
          <RuleCard title="Nothing banned" tone="muted" warnings={forRule("exclusions")} />
        ) : (
          rules.exclusions.map((x) => (
            <RuleCard key={x.label} kicker="Banned" title={`No ${x.label}`} tone="deny" warnings={forRule("exclusions").filter((w) => w.message.includes(x.label))}>
              <Chips words={x.keywords.slice(0, 10)} tone="deny" />
            </RuleCard>
          ))
        )}
        {rules.personalItems.length > 0 && (
          <RuleCard kicker="Mixed receipts" title="Personal items are stripped out" warnings={forRule("personalItems")}>
            <Chips words={rules.personalItems.map((p) => p.label)} />
          </RuleCard>
        )}
      </Section>

      <Section label="Checks">
        <div className="grid gap-3 sm:grid-cols-3">
          <RuleCard
            kicker="Weekends"
            title={rules.weekend === "allow" ? "Allowed" : rules.weekend === "flag" ? "Needs review" : "Rejected"}
            warnings={forRule("weekend")}
            tone={rules.weekend === "reject" ? "deny" : "default"}
          >
            {rules.weekend !== "allow" && rules.weekendOkOnTrips && <p className="mt-1 text-[12px] text-zinc-500">Waived on trips</p>}
          </RuleCard>
          <RuleCard kicker="Receipts" title={rules.receiptRequiredOver == null ? "Not required" : `Over ${usd(rules.receiptRequiredOver)}`} warnings={forRule("receipt")} />
          <RuleCard
            kicker="Anything else"
            title={rules.uncategorized === "reject" ? "Rejected" : rules.uncategorized === "flag" ? "Needs review" : "Allowed"}
            tone={rules.uncategorized === "reject" ? "deny" : "default"}
          />
        </div>
      </Section>
    </div>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 mt-5 text-[11px] font-medium uppercase tracking-[0.14em] text-zinc-500 first:mt-0">{label}</h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function PerDiemTable({ view }: { view?: PerDiemView }) {
  const cities = Object.keys(PER_DIEM) as CityKey[];
  return (
    <div className="mt-3">
      <div className="overflow-hidden rounded-xl ring-1 ring-white/[0.06]">
        <table className="w-full text-[13px]">
          <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-3 py-2 text-left font-medium">City</th>
              <th className="px-3 py-2 text-right font-medium">Hotel / night</th>
              <th className="px-3 py-2 text-right font-medium">Meals / day</th>
            </tr>
          </thead>
          <tbody>
            {cities.map((c) => {
              const r = view?.rates[c];
              return (
                <tr key={c} className="border-t border-white/[0.04]">
                  <td className="px-3 py-2 text-zinc-300">
                    {PER_DIEM[c].label}
                    {r?.source === "nimble" && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 align-middle" title="live via Nimble" />}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-zinc-100">{usd(r?.lodging ?? PER_DIEM[c].lodging)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-zinc-100">{usd(r?.meals ?? PER_DIEM[c].meals)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
        <span>
          {view?.source === "nimble" ? (
            <>
              Live GSA rates, updated <TimeAgo iso={view.fetchedAt} />
            </>
          ) : (
            "Built-in GSA-style table"
          )}
          {" · "}75% on first and last travel day
        </span>
        <PoweredBy by="Nimble" mock={!view?.live} />
      </div>
    </div>
  );
}
