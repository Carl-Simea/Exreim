import { NextResponse } from "next/server";
import { z } from "zod";
import { LineItem } from "@/lib/policy/types";
import { setChannel } from "@/lib/notify/sms";
import { runPurchase } from "../../_lib/run";
import { DINNER, SNEAKS } from "../../_lib/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Body = z.object({
  scenario: z.enum(["office", "beer", "giftcard", "netflix", "dinner"]),
  phone: z.string().trim().max(32).default(""),
  // only the office cart comes from the client; sneak and dinner carts are fixed server-side
  items: z.array(LineItem).max(20).optional(),
  amount: z.number().positive().max(10_000).optional(),
  /** "get updates on WhatsApp" ticked at checkout: texts to this phone go over WhatsApp */
  whatsapp: z.boolean().optional(),
});

/** Any phone number works: the digits are normalized and unknown numbers run as the demo employee. */
function e164(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return d ? `+${d}` : "+15550100000";
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  const b = parsed.data;
  const origin = new URL(req.url).origin;
  const fixed = b.scenario === "dinner" ? DINNER : SNEAKS.find((s) => s.key === b.scenario);
  const items = fixed ? fixed.items : (b.items ?? []);
  const amount = fixed?.amount ?? b.amount ?? items.reduce((s, i) => s + i.price, 0);
  if (!items.length || amount <= 0) return NextResponse.json({ error: "empty cart" }, { status: 400 });
  const phone = e164(b.phone);
  if (b.whatsapp !== undefined) await setChannel(phone, b.whatsapp ? "whatsapp" : "sms");
  const ev = await runPurchase(
    { scenario: b.scenario, phone, merchant: fixed?.merchant ?? "CVS Pharmacy", category: fixed?.category ?? "pharmacy", amount: Math.round(amount * 100) / 100, items },
    origin,
  );
  const { phone: _phone, ...event } = ev;
  return NextResponse.json({ event });
}
