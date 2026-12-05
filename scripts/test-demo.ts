// Runs the 4 demo charges through the real pipeline and prints their buckets.
//   npm run test:demo           agent-a's transactions in the reimburse db (real transaction ids)
//   npm run test:demo -- --local the local fake data in data/seed.ts (no database needed)
// Read-only: nothing is written to the database.
import "./env";
import { DEMO_CHARGE_IDS, findCharge } from "../data/seed";
import { closeDb } from "../lib/db";
import { toDecision } from "../lib/decisions";
import { scoreAndExplain, type ScoreOptions } from "../lib/pipeline";
import { DEMO_TXN, feedCategory, loadReimburse, reimburseDb } from "../lib/reimburse";
import type { Bucket, Charge, Decision } from "../lib/types";

type Case = { charge: Charge; opts: ScoreOptions; bucket: Bucket; note: string; agentA?: Decision | null };

const NOTES = {
  hotel: { bucket: "work", note: "Chicago hotel during trip, want 0.8+" },
  dinner: { bucket: "unsure", note: "$54 client dinner w/ 2 beers, want 0.4-0.8" },
  netflix: { bucket: "personal", note: "Netflix, want < 0.4" },
  youcom: { bucket: "personal", note: "Unknown merchant, You.com should name it; Saturday night, want < 0.4" },
} as const;

async function reimburseCases(): Promise<Case[] | string> {
  const db = await reimburseDb();
  if (!db) return "MONGODB_URI not set";
  const data = await loadReimburse(db);
  const tx = data.transactions;
  const maya = tx.filter((t) => t.employeeId === "emp_maya");
  const ids = {
    hotel: maya.find((t) => /hilton/i.test(t.merchant))?.id,
    dinner: tx.find((t) => t.id === DEMO_TXN.dinner)?.id,
    netflix: maya.filter((t) => /netflix/i.test(t.merchant)).sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0]?.id,
    youcom: tx.find((t) => t.id === DEMO_TXN.unknown)?.id,
  };
  const missing = Object.entries(ids).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return `missing in "${db.databaseName}": ${missing.join(", ")} (run agent-a's seed, then npm run score:reimburse)`;

  const decisions = db.collection<Decision>("decisions");
  const cases: Case[] = [];
  for (const [k, id] of Object.entries(ids) as [keyof typeof NOTES, string][]) {
    const t = tx.find((x) => x.id === id)!;
    cases.push({
      charge: data.charges.get(id)!,
      opts: { ctx: data.contexts.get(t.employeeId), feedCategory: feedCategory(t.category) },
      ...NOTES[k],
      agentA: await decisions.findOne({ transactionId: id }),
    });
  }
  return cases;
}

function localCases(): Case[] {
  return (Object.keys(NOTES) as (keyof typeof NOTES)[]).map((k) => ({
    charge: findCharge(DEMO_CHARGE_IDS[k])!,
    opts: {},
    ...NOTES[k],
  }));
}

async function main() {
  const youKey = process.env.YDC_API_KEY || process.env.YOU_API_KEY;
  let cases: Case[];
  let label: string;
  if (process.argv.includes("--local")) {
    cases = localCases();
    label = "local fake data";
  } else {
    const r = await reimburseCases();
    if (typeof r === "string") {
      console.error(`Can't use agent-a's data: ${r}\nTip: npm run test:demo -- --local`);
      await closeDb();
      process.exit(1);
    }
    cases = r;
    label = "agent-a transactions (reimburse db)";
  }
  console.log(
    `Data: ${label} | Gemini: ${process.env.GEMINI_API_KEY ? "on" : "off (template fallback)"} | You.com: ${
      youKey ? "on" : "off (keyword map only)"
    }\n`,
  );

  let failed = 0;
  const rows: string[][] = [];
  for (const c of cases) {
    const r = await scoreAndExplain(c.charge, c.opts);
    const ok = r.bucket === c.bucket;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${c.charge.id}  ${c.charge.merchantRaw}  $${c.charge.amount.toFixed(2)}  ${c.charge.timestamp}`);
    console.log(`      -> ${r.merchant.name} [${r.merchant.category}, via ${r.merchant.source}]`);
    console.log(`      score ${r.score.toFixed(2)}  bucket ${r.bucket.toUpperCase()}  (expected ${c.bucket}: ${c.note})`);
    for (const reason of r.reasons) console.log(`        ${reason}`);
    if (r.explanation) console.log(`      why: ${r.explanation}`);
    console.log();

    // Adapter check: the Decision must mirror the ScoreResult in agent-a's field names.
    const d = toDecision(r, "seed");
    const adapterOk =
      d.transactionId === r.chargeId &&
      d.employeeId === r.employeeId &&
      d.tier === r.bucket &&
      d.score === r.score &&
      d.reason === r.reasons.join("; ") &&
      JSON.stringify(d.signals) === JSON.stringify(r.reasons) &&
      d.createdAt === r.scoredAt &&
      d.source === "seed";
    if (!adapterOk) {
      failed++;
      console.log(`FAIL  ${c.charge.id}  decision adapter mismatch: ${JSON.stringify(d)}`);
    }
    const agentA = c.agentA === undefined ? "-" : c.agentA ? `${c.agentA.tier} ${c.agentA.score ?? ""}`.trim() : "(none)";
    rows.push([ok ? "PASS" : "FAIL", c.charge.id, `$${c.charge.amount.toFixed(2)}`, r.merchant.name, r.merchant.category, r.source, r.score.toFixed(2), r.bucket, agentA]);
  }
  const head = ["", "transaction", "amount", "merchant", "category", "source", "score", "bucket", "decision in db"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  for (const r of [head, w.map((n) => "-".repeat(n)), ...rows]) console.log(r.map((c, i) => c.padEnd(w[i])).join("  "));
  console.log();
  console.log(failed ? `${failed} problem(s)` : `All ${cases.length} demo charges landed in the right bucket.`);
  await closeDb();
  process.exit(failed ? 1 : 0);
}

main();
