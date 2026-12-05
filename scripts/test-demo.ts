// Runs the 4 demo charges through the real pipeline and prints their buckets.
//   npm run test:demo
import "./env";
import { DEMO_CHARGE_IDS, findCharge } from "../data/seed";
import { toDecision } from "../lib/decisions";
import { scoreAndExplain } from "../lib/pipeline";
import type { Bucket } from "../lib/types";

const expected: Record<string, { bucket: Bucket; note: string }> = {
  [DEMO_CHARGE_IDS.hotel]: { bucket: "work", note: "Chicago hotel during trip, want 0.8+" },
  [DEMO_CHARGE_IDS.dinner]: { bucket: "unsure", note: "$54 client dinner w/ 2 beers, want 0.4-0.8" },
  [DEMO_CHARGE_IDS.netflix]: { bucket: "personal", note: "Netflix, want < 0.4" },
  [DEMO_CHARGE_IDS.youcom]: { bucket: "personal", note: "Unknown merchant, You.com should name it; Saturday night, want < 0.4" },
};

const youKey = () => process.env.YDC_API_KEY || process.env.YOU_API_KEY;

async function main() {
  console.log(
    `Gemini: ${process.env.GEMINI_API_KEY ? "on" : "off (template fallback)"} | You.com: ${
      youKey() ? "on" : "off (keyword map only)"
    }\n`,
  );
  let failed = 0;
  const rows: string[][] = [];
  for (const [id, exp] of Object.entries(expected)) {
    const charge = findCharge(id)!;
    const r = await scoreAndExplain(charge);
    const ok = r.bucket === exp.bucket;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${charge.merchantRaw}  $${charge.amount.toFixed(2)}`);
    console.log(`      -> ${r.merchant.name} [${r.merchant.category}, via ${r.merchant.source}]`);
    console.log(`      score ${r.score.toFixed(2)}  bucket ${r.bucket.toUpperCase()}  (expected ${exp.bucket}: ${exp.note})`);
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
      console.log(`FAIL  ${id}  decision adapter mismatch: ${JSON.stringify(d)}`);
    }
    rows.push([ok ? "PASS" : "FAIL", id, `$${charge.amount.toFixed(2)}`, r.merchant.name, r.merchant.category, r.source, r.score.toFixed(2), r.bucket]);
  }
  const head = ["", "charge", "amount", "merchant", "category", "source", "score", "bucket"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  for (const r of [head, w.map((n) => "-".repeat(n)), ...rows]) console.log(r.map((c, i) => c.padEnd(w[i])).join("  "));
  console.log();
  const n = Object.keys(expected).length;
  console.log(failed ? `${failed} demo charge(s) in the wrong bucket` : `All ${n} demo charges landed in the right bucket.`);
  process.exit(failed ? 1 : 0);
}

main();
