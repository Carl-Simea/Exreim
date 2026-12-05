// POST /api/score
//   Body: a full charge { id, employeeId, merchantRaw, amount, timestamp, lat, lng, receipt? }
//   or a seed shortcut { chargeId: "demo-dinner" }.
//   Returns the ScoreResult (+ saved: boolean) and upserts it into MongoDB "scores".
// GET /api/score?limit=50  -> latest saved scores (handy for the dashboard)
import { findCharge } from "../../../data/seed";
import { getDb, saveScore } from "../../../lib/db";
import { saveDecision } from "../../../lib/decisions";
import { employeeExists, scoreAndExplain } from "../../../lib/pipeline";
import type { Charge } from "../../../lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseCharge(body: any): Charge | string {
  if (body && typeof body.chargeId === "string" && !body.merchantRaw) {
    return findCharge(body.chargeId) ?? `Unknown seed chargeId "${body.chargeId}"`;
  }
  const missing = ["id", "employeeId", "merchantRaw", "amount", "timestamp", "lat", "lng"].filter(
    (k) => body?.[k] === undefined || body?.[k] === null,
  );
  if (missing.length) return `Missing fields: ${missing.join(", ")}`;
  if (typeof body.amount !== "number" || typeof body.lat !== "number" || typeof body.lng !== "number")
    return "amount, lat and lng must be numbers";
  if (Number.isNaN(Date.parse(body.timestamp))) return "timestamp must be ISO 8601 (with local offset)";
  return body as Charge;
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }

  const charge = parseCharge(body);
  if (typeof charge === "string") return Response.json({ error: charge }, { status: 400 });
  if (!employeeExists(charge.employeeId))
    return Response.json({ error: `Unknown employeeId "${charge.employeeId}"` }, { status: 400 });

  const result = await scoreAndExplain(charge);

  let saved = false;
  try {
    saved = await saveScore(result);
    await saveDecision(result, "live"); // agent-a's dashboard format
  } catch (err) {
    console.error("[api/score] Mongo save failed:", err);
  }
  return Response.json({ ...result, saved });
}

export async function GET(req: Request) {
  const db = await getDb();
  if (!db) return Response.json({ error: "MONGODB_URI not set" }, { status: 503 });
  const limit = Math.min(Number(new URL(req.url).searchParams.get("limit")) || 50, 500);
  const rows = await db.collection("scores").find({}, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(limit).toArray();
  return Response.json(rows);
}
