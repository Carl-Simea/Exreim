// Scores agent-a's transactions (reimburse db) and writes decisions with the REAL transaction ids.
//   npm run score:reimburse                fill in decisions only where none exist (safe default)
//   npm run score:reimburse -- --overwrite  replace existing decisions too (keeps paidAt/amountPaid)
// Run agent-a's `npm run seed` first. Also adds the 2 demo records agent-a's seed lacks.
import "./env";
import { closeDb } from "../lib/db";
import { saveDecision } from "../lib/decisions";
import { scoreAndExplain } from "../lib/pipeline";
import { addDemoRecords, DEMO_TXN, feedCategory, loadReimburse, reimburseDb } from "../lib/reimburse";
import type { Decision } from "../lib/types";

async function main() {
  const overwrite = process.argv.includes("--overwrite");
  const db = await reimburseDb();
  if (!db) throw new Error("Set MONGODB_URI in .env.local first");

  await addDemoRecords(db);
  const data = await loadReimburse(db);
  if (!data.transactions.length) throw new Error(`No transactions in "${db.databaseName}". Run agent-a's seed first.`);

  const existing = new Set(
    (await db.collection<Decision>("decisions").find({}, { projection: { transactionId: 1 } }).toArray()).map(
      (d) => d.transactionId,
    ),
  );
  const demo = new Set<string>(Object.values(DEMO_TXN));
  const counts = { work: 0, unsure: 0, personal: 0 };
  let written = 0;
  let skipped = 0;
  for (const t of data.transactions) {
    if (!overwrite && existing.has(t.id) && !demo.has(t.id)) {
      skipped++;
      continue;
    }
    const r = await scoreAndExplain(data.charges.get(t.id)!, {
      ctx: data.contexts.get(t.employeeId),
      feedCategory: feedCategory(t.category),
      explain: demo.has(t.id), // Gemini only for the demo charges, to save quota
    });
    await saveDecision(r, "seed");
    counts[r.bucket]++;
    written++;
  }
  console.log(`db "${db.databaseName}": ${data.transactions.length} transactions`);
  console.log(`decisions written: ${written} ${JSON.stringify(counts)}, kept existing: ${skipped}${overwrite ? "" : " (use --overwrite to replace)"}`);
  await closeDb();
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
