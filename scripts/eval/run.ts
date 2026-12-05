// npx tsx scripts/eval/run.ts [--spec] [--verbose]
import { DEFAULT_CONFIG, SPEC_CONFIG } from "../../lib/scoring";
import { loadDataset, metrics, pct, score, split } from "./lib";

const useSpec = process.argv.includes("--spec");
const verbose = process.argv.includes("--verbose");
const cfg = useSpec ? SPEC_CONFIG : DEFAULT_CONFIG;
const ds = loadDataset();
const rows = score(ds, ds.charges, cfg);
const { train, test } = split(ds.charges);

function line(name: string, m: ReturnType<typeof metrics>) {
  return `${name.padEnd(8)} n=${String(m.n).padEnd(4)} work precision ${pct(m.workPrecision).padEnd(7)} unsure ${pct(m.unsureRate).padEnd(7)} auto-accuracy ${pct(m.autoAccuracy).padEnd(7)} overall ${pct(m.overallAccuracy).padEnd(7)} work recall ${pct(m.workRecall)}`;
}

console.log(`config: ${useSpec ? "SPEC (phase 1)" : "DEFAULT (tuned)"}`);
console.log(line("all", metrics(rows)));
console.log(line("train", metrics(score(ds, train, cfg))));
console.log(line("holdout", metrics(score(ds, test, cfg))));
const c = metrics(rows).counts;
console.log(`tiers: work ${c.work} (${c.workCorrect} right), unsure ${c.unsure}, personal ${c.personal} (${c.personalCorrect} right)`);

const wrong = rows.filter((x) => x.r.tier !== "unsure" && x.r.tier !== x.tx.label);
console.log(`\nmistakes (${wrong.length}):`);
for (const { tx, r } of wrong) console.log(`  ${tx.id} ${tx.label}->${r.tier} ${r.score} ${tx.merchant} | ${tx.note}\n      ${r.explanation}`);

if (verbose) {
  console.log("\nunsure:");
  for (const { tx, r } of rows.filter((x) => x.r.tier === "unsure"))
    console.log(`  ${tx.id} [${tx.label}] ${r.score} ${r.merchant.name} (${r.merchant.category}) | ${r.explanation}`);
}
