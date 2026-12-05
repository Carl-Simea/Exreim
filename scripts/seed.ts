/**
 *   npm run seed            wipe + reseed the db in MONGODB_URI
 *   npm run seed -- --dry   print what would be written, no db needed
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

import { buildSeedData, seedDatabase } from "../lib/seed";
import { getClient, getDb } from "../lib/db";

async function main() {
  if (process.argv.includes("--dry")) {
    const d = buildSeedData();
    const tiers = { work: 0, unsure: 0, personal: 0 };
    for (const x of d.decisions) tiers[x.tier]++;
    const byStatus: Record<string, number> = {};
    for (const t of d.transactions) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    console.log({ transactions: d.transactions.length, calendar: d.calendar.length, receipts: d.receipts.length, tiers, byStatus, tripDays: d.tripDays });
    for (const t of d.transactions.filter((t) => d.tripDays.includes(t.timestamp.slice(0, 10)) && t.employeeId === "emp_maya")) {
      const dec = d.decisions.find((x) => x.transactionId === t.id)!;
      console.log(t.merchant.padEnd(16), String(t.amount).padStart(7), dec.tier.padEnd(8), dec.score, t.status);
    }
    return;
  }
  const res = await seedDatabase(await getDb());
  console.log("seeded", res);
  await (await getClient()).close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
