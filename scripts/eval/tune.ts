// npx tsx scripts/eval/tune.ts [samples] [--write]
// Random search over weights + thresholds.
// Constraint while tuning: work precision >= 97% (margin over the 95% goal) and unsure <= 18%.
// Objective: overall accuracy (unsure counts as wrong); within 1 point of the best, closest to the spec weights.
// Honest estimate: 3-fold cross-validation (tune on 2 folds, score the held-out fold, pool the results).
// Final config: tuned on all charges. --write saves it to lib/scoring/tuned.json.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SPEC_CONFIG } from "../../lib/scoring";
import type { ScoringConfig, SignalKey } from "../../lib/scoring";
import { giftGuard } from "../../lib/scoring/signals2";
import { loadDataset, metrics, pct, score, type LabeledCharge } from "./lib";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 60000);
const WRITE = process.argv.includes("--write");
const PREC = 0.97;
const MAX_UNSURE = 0.18;
const KEYS: SignalKey[] = ["calendar", "trip", "office", "merchantType", "feedback", "receipt", "shipping", "recurring", "role"];

const ds = loadDataset();

// Signal values don't depend on weights, so compute breakdowns once and re-weight in memory.
type Fast = {
  id: string;
  label: LabeledCharge["label"];
  sig: Record<SignalKey, { v: number; on: boolean }>;
  possibleTrip: boolean;
  noHistory: boolean;
  learned?: "work" | "personal";
  gift: boolean; // gift guard would cap a "work" result at unsure (same rule as the real scorer)
};
const fast: Fast[] = score(ds, ds.charges, SPEC_CONFIG).map(({ tx, r }) => {
  const sig = {} as Fast["sig"];
  for (const s of r.breakdown) sig[s.key] = { v: s.value, on: s.applicable !== false };
  const trip = r.breakdown.find((s) => s.key === "trip");
  const fb = r.breakdown.find((s) => s.key === "feedback");
  return {
    id: tx.id,
    label: tx.label,
    sig,
    possibleTrip: !!trip?.note?.startsWith("possible"),
    noHistory: !fb?.note,
    learned: r.learned,
    gift: giftGuard(r.merchant, r.breakdown) !== null,
  };
});

function tierOf(f: Fast, c: ScoringConfig): "work" | "unsure" | "personal" {
  let num = 0;
  let den = 0;
  for (const k of KEYS) {
    const s = f.sig[k];
    if (!s.on) continue;
    let v = s.v;
    if (k === "trip" && f.possibleTrip) v = c.unconfirmedTripValue;
    if (k === "feedback" && f.noHistory) v = c.neutralFeedback;
    num += v * c.weights[k];
    den += c.weights[k];
  }
  let sc = num / (den || 1);
  if (f.learned === "work") sc = Math.max(sc, c.workThreshold);
  if (f.learned === "personal") sc = Math.min(sc, c.unsureThreshold - 0.01);
  if (sc >= c.workThreshold && f.gift && f.learned !== "work") return "unsure";
  return sc >= c.workThreshold ? "work" : sc >= c.unsureThreshold ? "unsure" : "personal";
}

type Counts = { n: number; work: number; workCorrect: number; personal: number; personalCorrect: number };
function count(set: Fast[], c: ScoringConfig): Counts {
  const out: Counts = { n: set.length, work: 0, workCorrect: 0, personal: 0, personalCorrect: 0 };
  for (const f of set) {
    const t = tierOf(f, c);
    if (t === "work") {
      out.work++;
      if (f.label === "work") out.workCorrect++;
    } else if (t === "personal") {
      out.personal++;
      if (f.label === "personal") out.personalCorrect++;
    }
  }
  return out;
}
const prec = (c: Counts) => (c.work ? c.workCorrect / c.work : 1);
const unsure = (c: Counts) => (c.n - c.work - c.personal) / c.n;
const acc = (c: Counts) => (c.workCorrect + c.personalCorrect) / c.n;

function tune(set: Fast[], seed: number): ScoringConfig | null {
  let rng = seed;
  const rand = () => (rng = (rng * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const feasible: { c: ScoringConfig; acc: number; dist: number }[] = [];
  for (let i = 0; i < N; i++) {
    const raw = KEYS.map(() => 0.05 + rand());
    // shipping has a single labeled example: it can't be learned, so its weight is set by design (>= 0.15)
    const si = KEYS.indexOf("shipping");
    raw[si] = Math.max(raw[si], 0.15 * raw.reduce((a, b) => a + b, 0) / (1 - 0.15));
    const sum = raw.reduce((a, b) => a + b, 0);
    const weights = Object.fromEntries(KEYS.map((k, j) => [k, r2(raw[j] / sum)])) as ScoringConfig["weights"];
    const work = r2(0.45 + rand() * 0.45);
    const c: ScoringConfig = {
      ...SPEC_CONFIG,
      weights,
      workThreshold: work,
      unsureThreshold: r2(Math.max(0.1, work - 0.05 - rand() * 0.35)),
      unconfirmedTripValue: r2(rand() * 0.5),
      neutralFeedback: r2(0.2 + rand() * 0.5),
    };
    const m = count(set, c);
    if (prec(m) < PREC || unsure(m) > MAX_UNSURE || m.work === 0) continue;
    feasible.push({ c, acc: acc(m), dist: distToSpec(c) });
  }
  if (!feasible.length) return null;
  // many configs tie on a small set; among those within 1 point of the best, stay closest to the spec weights
  const top = Math.max(...feasible.map((f) => f.acc));
  return feasible.filter((f) => f.acc >= top - 0.01).sort((a, b) => a.dist - b.dist)[0].c;
}

function distToSpec(c: ScoringConfig): number {
  return KEYS.reduce((s, k) => s + Math.abs(c.weights[k] - SPEC_CONFIG.weights[k]), 0);
}

// ---- 3-fold CV ----
const folds = [0, 1, 2].map((k) => fast.filter((_, i) => i % 3 === k));
const pooled: Counts = { n: 0, work: 0, workCorrect: 0, personal: 0, personalCorrect: 0 };
console.log(`3-fold cross-validation (${N} samples per fold, tuning target: precision >= ${pct(PREC)}, unsure <= ${pct(MAX_UNSURE)})`);
for (let k = 0; k < 3; k++) {
  const train = folds.filter((_, j) => j !== k).flat();
  const c = tune(train, 1000 + k);
  if (!c) {
    console.log(`  fold ${k}: no config met the constraints on its training folds`);
    continue;
  }
  const m = count(folds[k], c);
  for (const key of Object.keys(pooled) as (keyof Counts)[]) pooled[key] += m[key];
  console.log(`  fold ${k} held-out: n=${m.n} work precision ${pct(prec(m))} (${m.workCorrect}/${m.work}) unsure ${pct(unsure(m))} accuracy ${pct(acc(m))}`);
}
console.log(`  pooled held-out: work precision ${pct(prec(pooled))} (${pooled.workCorrect}/${pooled.work}) unsure ${pct(unsure(pooled))} accuracy ${pct(acc(pooled))}`);

// ---- final config on everything ----
const final = tune(fast, 7);
if (!final) {
  console.log("\nno config met the constraints on the full set");
  process.exit(1);
}
console.log("\nfinal config (tuned on all 100):");
console.log(JSON.stringify(final, null, 2));
const all = metrics(score(ds, ds.charges, final)); // verify with the real scorer, not the fast path
console.log(`in-sample: work precision ${pct(all.workPrecision)} unsure ${pct(all.unsureRate)} accuracy ${pct(all.overallAccuracy)} work recall ${pct(all.workRecall)}`);

if (WRITE) {
  writeFileSync(join(__dirname, "../../lib/scoring/tuned.json"), JSON.stringify(final, null, 2) + "\n");
  console.log("wrote lib/scoring/tuned.json");
}
