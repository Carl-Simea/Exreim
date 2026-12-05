// npx tsx scripts/eval/mongo.ts [--limit 5000] [--json out.json]
// Runs the scorer over agent A's generated dataset in MongoDB Atlas and reports
// accuracy, work precision, unsure rate and scoring latency.
// Ground truth: transactions.label | truth | groundTruth ("work" | "personal").
// Each charge is scored with only what was known at that moment (earlier charges, earlier answers).
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { scoreTransaction, type Transaction } from "../../lib/scoring";
import { buildContext, EmployeeDoc, EventDoc, FeedbackDoc, parseAll, ReceiptDoc, TxDoc, type Docs } from "../../lib/scoring/context";
import { getDb } from "../../lib/sponsors/mongodb";
import { pct } from "./lib";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const LIMIT = Number(arg("--limit") ?? 100000);
const JSON_OUT = arg("--json");

const Label = z.enum(["work", "personal"]);
const LabeledTx = TxDoc.extend({
  label: Label.optional(),
  truth: Label.optional(),
  groundTruth: Label.optional(),
});

async function main() {
  const db = await getDb();
  if (!db) {
    console.error("MONGODB_URI is not set (or Atlas is unreachable). Nothing to evaluate.");
    process.exit(1);
  }
  const [emps, events, txs, receipts, feedback] = await Promise.all([
    db.collection("employees").find({}).toArray(),
    db.collection("calendar").find({}).toArray(),
    db.collection("transactions").find({}).sort({ timestamp: 1 }).limit(LIMIT).toArray(),
    db.collection("receipts").find({}).toArray(),
    db.collection("feedback").find({}).toArray(),
  ]);

  const labeled = parseAll(LabeledTx, txs)
    .map((t) => ({ t, label: t.label ?? t.truth ?? t.groundTruth }))
    .filter((x): x is { t: z.infer<typeof LabeledTx>; label: "work" | "personal" } => x.label !== undefined);
  if (!labeled.length) {
    console.error(`found ${txs.length} transactions but none with a label/truth/groundTruth field`);
    process.exit(1);
  }

  const docsByEmp = new Map<string, Docs>();
  for (const e of parseAll(EmployeeDoc, emps)) docsByEmp.set(e.id, { employee: e, events: [], charges: [], receipts: [], feedback: [] });
  for (const ev of parseAll(EventDoc, events)) docsByEmp.get(ev.employeeId)?.events.push(ev);
  for (const r of parseAll(ReceiptDoc, receipts)) docsByEmp.get(r.employeeId)?.receipts.push(r);
  for (const f of parseAll(FeedbackDoc, feedback)) docsByEmp.get(f.employeeId)?.feedback.push(f);
  for (const { t } of labeled) {
    const { label: _a, truth: _b, groundTruth: _c, ...tx } = t;
    docsByEmp.get(t.employeeId)?.charges.push(tx as Transaction);
  }

  let work = 0, workCorrect = 0, personal = 0, personalCorrect = 0, labeledWork = 0;
  const times: number[] = [];
  const mistakes: string[] = [];
  for (const { t, label } of labeled) {
    const docs = docsByEmp.get(t.employeeId);
    if (!docs) continue;
    const { label: _a, truth: _b, groundTruth: _c, ...tx } = t;
    const t0 = performance.now();
    const ctx = buildContext(docs, tx.timestamp);
    const r = scoreTransaction(tx as Transaction, ctx);
    times.push(performance.now() - t0);
    if (label === "work") labeledWork++;
    if (r.tier === "work") {
      work++;
      if (label === "work") workCorrect++;
      else if (mistakes.length < 25) mistakes.push(`${tx.id} personal->work ${r.score} ${tx.merchant} | ${r.explanation}`);
    } else if (r.tier === "personal") {
      personal++;
      if (label === "personal") personalCorrect++;
      else if (mistakes.length < 25) mistakes.push(`${tx.id} work->personal ${r.score} ${tx.merchant} | ${r.explanation}`);
    }
  }

  const n = times.length;
  times.sort((a, b) => a - b);
  const q = (p: number) => times[Math.min(n - 1, Math.floor(p * n))].toFixed(1);
  const result = {
    n,
    workPrecision: work ? workCorrect / work : 1,
    workRecall: labeledWork ? workCorrect / labeledWork : 0,
    unsureRate: (n - work - personal) / n,
    autoAccuracy: work + personal ? (workCorrect + personalCorrect) / (work + personal) : 0,
    overallAccuracy: (workCorrect + personalCorrect) / n,
    latencyMs: { p50: Number(q(0.5)), p95: Number(q(0.95)), max: Number(times[n - 1].toFixed(1)) },
  };
  console.log(`charges ${n} (${labeledWork} work)`);
  console.log(`work precision ${pct(result.workPrecision)} (${workCorrect}/${work})  unsure ${pct(result.unsureRate)}  auto-accuracy ${pct(result.autoAccuracy)}  overall ${pct(result.overallAccuracy)}  work recall ${pct(result.workRecall)}`);
  console.log(`scoring latency p50 ${result.latencyMs.p50}ms  p95 ${result.latencyMs.p95}ms  max ${result.latencyMs.max}ms (no llm)`);
  if (mistakes.length) console.log(`\nfirst ${mistakes.length} mistakes:\n  ${mistakes.join("\n  ")}`);
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ ...result, mistakes }, null, 2));
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
