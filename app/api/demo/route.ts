// Demo stage backend. Only works in DEMO_MODE (on by default on Vercel).
//   POST {action:"reset"}                         wipe + reseed the db (policy is kept)
//   POST {action:"reply", phone, text?, transactionId?}   answer the Y/N text without Twilio
//   POST {action:"sneak", item:"beer"|"giftcard"|"netflix", phone}
//   POST {action:"client_dinner", phone}          client dinner on the calendar -> charge -> paid -> Monk rebill
//   GET  ?tx=<id>&phone=<e164>                    everything the stage shows for one charge
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { seedDatabase } from "@/lib/seed";
import { deps } from "@/lib/payout/deps";
import { isDemo } from "@/lib/payout/demo";
import { handleReply } from "@/lib/notify/reply";
import { latencyReport } from "@/lib/payout/timing";
import { POST as charge } from "../charge/route";
import { findOrCreateDemoEmployee } from "@/lib/demo-employee";
import { DINNER_RECEIPT } from "@/lib/policy/receipt-sample";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Phone = z.string().regex(/^\+\d{8,15}$/);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset") }),
  z.object({ action: z.literal("reply"), phone: Phone, text: z.string().max(20).default("Y"), transactionId: z.string().optional() }),
  z.object({ action: z.literal("sneak"), item: z.enum(["beer", "giftcard", "netflix"]), phone: Phone }),
  z.object({ action: z.literal("client_dinner"), phone: Phone }),
]);

type Cart = { name: string; quantity: number; price: number }[];
const sum = (items: Cart) => Math.round(items.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;

const SNEAKS: Record<string, { merchant: string; category: string; items?: Cart; amount?: number; ask: boolean }> = {
  // policy cuts the beer and pays the food
  beer: {
    merchant: "Joe's Burger Bar",
    category: "restaurant",
    items: [
      { name: "Cheeseburger", quantity: 1, price: 16.5 },
      { name: "IPA beer", quantity: 2, price: 9.5 },
    ],
    ask: true,
  },
  // gift cards are banned outright: nothing is paid
  giftcard: { merchant: "Staples", category: "office_supplies", items: [{ name: "Visa gift card", quantity: 1, price: 100 }], ask: true },
  // a subscription: scored personal, sealed by Oasis, the company only sees an amount
  netflix: { merchant: "Netflix.com", category: "streaming", amount: 15.49, ask: false },
};

// the same lines the /demo receipt shows with boxes (lib/policy/receipt-sample.ts)
const DINNER: Cart = DINNER_RECEIPT.items.map((it) => ({ name: it.name, quantity: 1, price: it.price }));
const DINNER_TOTAL = DINNER_RECEIPT.total ?? sum(DINNER);

async function postCharge(body: Record<string, unknown>) {
  const res = await charge(
    new Request("http://demo.local/api/charge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> & { transaction?: { id: string; status: string } } };
}

export async function POST(req: Request) {
  if (!isDemo()) return NextResponse.json({ error: "demo endpoints need DEMO_MODE" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
  const b = parsed.data;

  if (b.action === "reset") {
    const db = await getDb();
    const keep = new Set(["policy", "marketPriceCache", "perDiemCache"]);
    const cols = (await db.listCollections({}, { nameOnly: true }).toArray()) as { name: string }[];
    await Promise.all(cols.filter((c) => !keep.has(c.name) && !c.name.startsWith("system.")).map((c) => db.collection(c.name).deleteMany({})));
    const seeded = await seedDatabase(db);
    return NextResponse.json({ ok: true, seeded });
  }

  if (b.action === "reply") {
    const r = await handleReply(b.phone, b.text, { channel: "sms", transactionId: b.transactionId });
    return NextResponse.json({ ok: r.handled, ...r });
  }

  const now = deps.now().toISOString();
  if (b.action === "sneak") {
    const s = SNEAKS[b.item];
    const out = await postCharge({
      phone: b.phone,
      merchant: s.merchant,
      category: s.category,
      amount: s.items ? sum(s.items) : s.amount,
      items: s.items,
      timestamp: now,
      demo: s.ask,
    });
    const txId = out.json.transaction?.id;
    // the employee says "yes, work" so the policy is what has to stop it
    if (txId && out.json.transaction?.status === "unsure") await handleReply(b.phone, "Y", { channel: "sms", transactionId: txId });
    return NextResponse.json({ ...out.json, transactionId: txId }, { status: out.status });
  }

  // client dinner: the calendar says who it was with, so the charge is work and billable to that client
  const c = await deps.collections();
  const emp = await findOrCreateDemoEmployee(c, b.phone);
  if (!emp) return NextResponse.json({ error: "no demo employee" }, { status: 404 });
  const start = new Date(Date.now() - 90 * 60_000).toISOString();
  const end = new Date(Date.now() + 30 * 60_000).toISOString();
  await c.calendar.insertOne({
    id: `ev_demo_${Date.now()}`,
    employeeId: emp.id,
    title: "Dinner w/ Northwind exec team",
    kind: "client_dinner",
    start,
    end,
    location: { lat: emp.office.lat, lng: emp.office.lng, label: "Carbone" },
  } as never);
  const out = await postCharge({ phone: b.phone, merchant: "Carbone", category: "restaurant", amount: DINNER_TOTAL, items: DINNER, scoreCart: false, timestamp: now });
  const txId = out.json.transaction?.id;
  if (txId && out.json.transaction?.status === "unsure") await handleReply(b.phone, "Y", { channel: "sms", transactionId: txId });
  return NextResponse.json({ ...out.json, transactionId: txId }, { status: out.status });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const txId = url.searchParams.get("tx");
  const phone = url.searchParams.get("phone");
  const c = await deps.collections();
  const db = await deps.db();
  const noId = { projection: { _id: 0 } } as const;
  const [tx, decision, payout, texts, latency, stats] = await Promise.all([
    txId ? c.transactions.findOne({ id: txId }, noId) : null,
    txId ? c.decisions.findOne({ transactionId: txId }, { projection: { _id: 0, sealed: 0 } }) : null,
    txId ? db.collection("payouts").findOne({ transactionId: txId }, noId) : null,
    phone ? c.messages.find({ to: phone }, noId).sort({ createdAt: 1 }).limit(20).toArray() : [],
    latencyReport(20).catch(() => null),
    c.decisions.countDocuments({ paidAt: { $exists: true } }),
  ]);
  return NextResponse.json(
    {
      demo: isDemo(),
      tx,
      decision,
      payout,
      texts,
      timing: latency?.recent.find((r) => r.transactionId === txId) ?? null,
      paidCount: stats,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
