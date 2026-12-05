import { NextResponse } from "next/server";
import { POST as postCharge } from "@/app/api/charge/route";
import { isSimSms } from "@/lib/notify/sim";
import { deps } from "@/lib/payout/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEMO_EMPLOYEE_ID = "emp_maya";
const DEMO_TX_ID = "txn_demo_dinner";

// Used if the seed doesn't have txn_demo_dinner: $54 at Joe's Tavern during Maya's client dinner.
const FALLBACK = {
  merchant: "Joe's Tavern",
  category: "restaurant",
  amount: 54,
  timestamp: "2026-12-03T00:40:00.000Z",
  lat: 40.7559,
  lng: -73.9866,
};
const FALLBACK_ITEMS = [
  { name: "Steak frites", amount: 24 },
  { name: "Grilled salmon", amount: 16 },
  { name: "Draft beer", amount: 7 },
  { name: "Draft beer", amount: 7 },
];

// POST: replays the txn_demo_dinner charge through the real /api/charge, so Maya's phone gets the Y/N text.
export async function POST() {
  if (!isSimSms()) return NextResponse.json({ error: "sim mode is off (set SMS_MODE=sim)" }, { status: 404 });

  const c = await deps.collections();
  const maya = await c.employees.findOne({ id: DEMO_EMPLOYEE_ID });
  if (!maya) return NextResponse.json({ error: `no employee ${DEMO_EMPLOYEE_ID}; run the seed` }, { status: 404 });

  // a Y always answers the latest open question, so don't stack a second one on top of it
  const open = await c.transactions.findOne({ employeeId: maya.id, status: "unsure" });
  if (open) {
    return NextResponse.json(
      { error: `Maya still has an open question ($${open.amount.toFixed(2)} at ${open.merchant}). Answer it first.` },
      { status: 409 },
    );
  }

  const src = (await c.transactions.findOne({ id: DEMO_TX_ID }, { projection: { _id: 0 } })) ?? FALLBACK;
  const receipt = await (await deps.db())
    .collection<{ transactionId: string; items: { name: string; amount: number }[] }>("receipt_items")
    .findOne({ transactionId: DEMO_TX_ID });
  // one line per item name, like a real receipt ("2× Draft beer"), so texts read "2 draft beers excluded".
  // price is the line total (quantity already applied), per lib/policy/types LineItem.
  const lines = new Map<string, { name: string; quantity: number; price: number }>();
  for (const i of receipt?.items ?? FALLBACK_ITEMS) {
    const line = lines.get(i.name) ?? { name: i.name, quantity: 0, price: 0 };
    line.quantity += 1;
    line.price = Math.round((line.price + i.amount) * 100) / 100;
    lines.set(i.name, line);
  }
  const items = [...lines.values()];

  const req = new Request("http://sim.local/api/charge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: maya.phone,
      merchant: src.merchant,
      category: src.category,
      amount: src.amount,
      timestamp: src.timestamp,
      lat: src.lat,
      lng: src.lng,
      items,
      // the team's scorer reads Joe's Tavern as a bar (personal); demo charges always ask Y/N
      demo: true,
    }),
  });
  const res = await postCharge(req);
  const json = await res.json();
  // remember it so /api/sim/reset can remove exactly these charges (and nothing from the seed)
  if (res.ok && json.orderId) {
    await (await deps.db()).collection("sim_demo_charges").insertOne({ transactionId: json.orderId, createdAt: deps.now().toISOString() });
  }
  return NextResponse.json(json, { status: res.status });
}
