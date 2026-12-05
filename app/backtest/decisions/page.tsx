import type { Metadata } from "next";
import { archilConfigured } from "@/lib/sponsors/archil";
import { getDecision, listDecisions } from "@/lib/policy/timemachine";
import { seedTimeMachine } from "../actions";
import TimeMachine from "./TimeMachine";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Decision time machine · Instant Reimbursement" };

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  let list = await listDecisions(50);
  // first visit on a fresh deploy: snapshot one decision of each kind so there's something to replay
  if (list.length === 0) list = await seedTimeMachine();
  const selectedId = id && /^dec_[0-9a-f]{16}$/.test(id) ? id : list[0]?.id;
  const selected = selectedId ? await getDecision(selectedId) : null;
  return <TimeMachine list={list} initial={selected?.snapshot ?? null} initialId={selected?.index.id ?? null} archilLive={archilConfigured()} />;
}
