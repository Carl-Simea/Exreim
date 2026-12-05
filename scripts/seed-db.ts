// Pushes the fake data to MongoDB and scores every charge (so the dashboard has data).
//   npm run seed:db
// Gemini is only called for the demo charges to save time and quota.
import "./env";
import { calendarEvents, charges, company, DEMO_CHARGE_IDS, employees, trips } from "../data/seed";
import { closeDb, getDb, saveScore } from "../lib/db";
import { decisionsCollection, saveDecision } from "../lib/decisions";
import { scoreAndExplain } from "../lib/pipeline";

async function main() {
  const db = await getDb();
  if (!db) throw new Error("Set MONGODB_URI in .env.local first");

  // Wipes and reloads only this app's collections.
  const reload = async (name: string, docs: object[]) => {
    await db.collection(name).deleteMany({});
    if (docs.length) await db.collection(name).insertMany(docs.map((d) => ({ ...d })));
    console.log(`${name}: ${docs.length}`);
  };
  await reload("companies", [company]);
  await reload("employees", employees);
  await reload("calendarEvents", calendarEvents);
  await reload("trips", trips);
  await reload("charges", charges);
  await db.collection("scores").deleteMany({});

  // agent-a's "decisions" lives in a shared db: only remove decisions for OUR charge ids.
  const decisions = (await decisionsCollection())!;
  await decisions.deleteMany({ transactionId: { $in: charges.map((c) => c.id) } });

  const demo = new Set<string>(Object.values(DEMO_CHARGE_IDS));
  const counts = { work: 0, unsure: 0, personal: 0 };
  for (const c of charges) {
    const r = await scoreAndExplain(c, { explain: demo.has(c.id) });
    await saveScore(r);
    await saveDecision(r, "seed");
    counts[r.bucket]++;
  }
  console.log("scores:", counts);
  console.log(`decisions: ${await decisions.countDocuments({ source: "seed" })} (db "${decisions.dbName}")`);
  await closeDb();
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
