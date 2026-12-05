import { NextResponse } from "next/server";
import { z } from "zod";
import { setChannel } from "@/lib/notify/sms";
import { runPurchase } from "../../_lib/run";
import { SNEAKS } from "../../_lib/scenarios";
import { STORES, storeByScenario, storeBySlug, totals } from "../../_lib/stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Body = z.object({
  /** /checkout/<store> sends the store slug; the stage's dinner button sends scenario "dinner" */
  store: z.enum(STORES.map((s) => s.slug) as [string, ...string[]]).optional(),
  scenario: z.enum(["office", "supplies", "dinner", "bar", "beer", "giftcard", "netflix"]).optional(),
  phone: z.string().trim().max(32).default(""),
  /** "get updates on WhatsApp" ticked at checkout: texts to this phone go over WhatsApp */
  whatsapp: z.boolean().optional(),
});

/** Any US number works: digits only, a leading 1 is dropped, 10 digits -> +1XXXXXXXXXX. */
function e164(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length === 10) return `+1${d}`;
  return d ? `+${d}` : "+15550100000";
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
  const b = parsed.data;
  const origin = new URL(req.url).origin;
  // carts are fixed server-side: the phone only picks the store
  const store = b.store ? storeBySlug(b.store) : b.scenario ? storeByScenario(b.scenario) : storeBySlug("corner-pharmacy");
  const sneak = !store && b.scenario ? SNEAKS.find((s) => s.key === b.scenario) : null;
  if (!store && !sneak) return NextResponse.json({ error: "unknown store" }, { status: 400 });
  const phone = e164(b.phone);
  if (b.whatsapp !== undefined) await setChannel(phone, b.whatsapp ? "whatsapp" : "sms");
  const purchase = store
    ? {
        scenario: store.scenario,
        phone,
        merchant: store.merchant,
        category: store.category,
        amount: totals(store).total,
        items: store.items.map((i) => ({ name: i.quantity > 1 ? i.name : `${i.name} (${i.detail})`, quantity: i.quantity, price: i.price })),
      }
    : { scenario: sneak!.key, phone, merchant: sneak!.merchant, category: sneak!.category, amount: sneak!.amount ?? 0, items: sneak!.items };
  // the dinner uses the printed receipt's lines (boxes on the stage line up with them)
  if (purchase.scenario === "dinner") purchase.items = store!.items.map((i) => ({ name: i.name, quantity: i.quantity, price: i.price }));
  const ev = await runPurchase(purchase, origin);
  const { phone: _phone, ...event } = ev;
  return NextResponse.json({ event });
}
