import { NextResponse } from "next/server";
import { getEvent, latestEvents, paidStats, type DemoEvent } from "../../_lib/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pub = ({ phone: _phone, ...e }: DemoEvent) => e;
const noStore = { headers: { "Cache-Control": "no-store" } };

/** ?id=<event> -> that one charge (the buyer's confirmation screen polls this). No id -> the big screen. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    const e = await getEvent(id);
    return e ? NextResponse.json({ now: Date.now(), event: pub(e) }, noStore) : NextResponse.json({ error: "not found" }, { status: 404, ...noStore });
  }
  const [events, stats] = await Promise.all([latestEvents(6), paidStats()]);
  return NextResponse.json({ now: Date.now(), events: events.map(pub), ...stats }, noStore);
}
