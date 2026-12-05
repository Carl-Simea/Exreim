import { NextResponse } from "next/server";
import { z } from "zod";
import { POST as postCharge } from "@/app/api/charge/route";
import { isSimSms } from "@/lib/notify/sim";
import { deps } from "@/lib/payout/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEMO_EMPLOYEE_ID = "emp_maya";
const DINNER_TX_ID = "txn_demo_dinner";

type Item = { name: string; quantity: number; price: number };
type DemoCharge = {
  merchant: string;
  category: string;
  amount: number;
  timestamp: string;
  lat: number;
  lng: number;
  items: Item[];
  /** force "unsure" so the employee gets the Y/N text (see /api/charge) */
  askEmployee: boolean;
};

// Used if the seed doesn't have txn_demo_dinner: $54 at Joe's Tavern during Maya's client dinner.
const DINNER_FALLBACK = {
  merchant: "Joe's Tavern",
  category: "restaurant",
  amount: 54,
  timestamp: "2026-12-03T00:40:00.000Z",
  lat: 40.7559,
  lng: -73.9866,
};
const DINNER_FALLBACK_ITEMS = [
  { name: "Steak frites", amount: 24 },
  { name: "Grilled salmon", amount: 16 },
  { name: "Draft beer", amount: 7 },
  { name: "Draft beer", amount: 7 },
];

// $250, one night at the Hilton during Maya's Chicago trip (Nov 17-19). Scored as work, and at or
// over the $100 auto-pay limit, so it goes to the manager's phone for Y/N. The room line counts
// as the receipt, so nobody is asked for a photo (the sim phone can't send one).
const HOTEL: DemoCharge = {
  merchant: "Hilton Chicago",
  category: "hotel",
  amount: 250,
  timestamp: "2026-11-18T17:00:00.000Z",
  lat: 41.872112,
  lng: -87.623289,
  items: [{ name: "Room, 1 night", quantity: 1, price: 250 }],
  askEmployee: false,
};

async function dinner(): Promise<DemoCharge> {
  const c = await deps.collections();
  const src = (await c.transactions.findOne({ id: DINNER_TX_ID }, { projection: { _id: 0 } })) ?? DINNER_FALLBACK;
  const receipt = await (await deps.db())
    .collection<{ transactionId: string; items: { name: string; amount: number }[] }>("receipt_items")
    .findOne({ transactionId: DINNER_TX_ID });
  // one line per item name, like a real receipt ("2× Draft beer"), so texts read "2 draft beers excluded".
  // price is the line total (quantity already applied), per lib/policy/types LineItem.
  const lines = new Map<string, Item>();
  for (const i of receipt?.items ?? DINNER_FALLBACK_ITEMS) {
    const line = lines.get(i.name) ?? { name: i.name, quantity: 0, price: 0 };
    line.quantity += 1;
    line.price = Math.round((line.price + i.amount) * 100) / 100;
    lines.set(i.name, line);
  }
  const { merchant, category, amount, timestamp, lat, lng } = src;
  // the team's scorer reads Joe's Tavern as a bar (personal); the demo always asks Maya Y/N
  return { merchant, category, amount, timestamp, lat, lng, items: [...lines.values()], askEmployee: true };
}

const Body = z.object({ kind: z.enum(["dinner", "hotel"]).default("dinner") });

// POST {kind?: "dinner" | "hotel"}: runs a demo charge through the real /api/charge.
//   dinner: $54 txn_demo_dinner replay -> Maya gets "Work expense? Reply Y or N"
//   hotel:  $250 Hilton Chicago        -> manager gets "Maya requests $250.00 hotel, approve? Y/N"
export async function POST(req: Request) {
  if (!isSimSms()) return NextResponse.json({ error: "sim mode is off (set SMS_MODE=sim)" }, { status: 404 });
  const parsed = Body.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: "kind must be dinner or hotel" }, { status: 400 });
  const { kind } = parsed.data;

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
  const waiting = await (await deps.db()).collection("payouts").findOne({ employeeId: maya.id, status: "needs_approval" });
  if (waiting) {
    return NextResponse.json(
      { error: `The manager still has an approval waiting ($${Number(waiting.amount).toFixed(2)}). Answer it first.` },
      { status: 409 },
    );
  }

  const charge = kind === "hotel" ? HOTEL : await dinner();
  const res = await postCharge(
    new Request("http://sim.local/api/charge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: maya.phone,
        merchant: charge.merchant,
        category: charge.category,
        amount: charge.amount,
        timestamp: charge.timestamp,
        lat: charge.lat,
        lng: charge.lng,
        items: charge.items,
        ...(charge.askEmployee ? { demo: true } : {}),
      }),
    }),
  );
  const json = await res.json();
  // remember it so /api/sim/reset can remove exactly these charges (and nothing from the seed)
  if (res.ok && json.orderId) {
    await (await deps.db()).collection("sim_demo_charges").insertOne({ transactionId: json.orderId, kind, createdAt: deps.now().toISOString() });
  }
  return NextResponse.json(json, { status: res.status });
}
