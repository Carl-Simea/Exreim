// SMS_MODE=sim: no texts leave the app. Every outgoing text (and every simulated reply) is stored
// in the `sim_messages` collection, and the /phone page renders them as two phone threads.
// SMS_MODE=live (or unset) keeps the real Twilio path in lib/notify/sms.ts.
import { deps } from "@/lib/payout/deps";

export type SimMessage = {
  to: string;
  from: string;
  body: string;
  direction: "in" | "out";
  createdAt: string;
};

export const isSimSms = () => (process.env.SMS_MODE ?? "").trim().toLowerCase() === "sim";

/** The number the app "texts from" in sim mode: the real Twilio number if set, else a placeholder. */
export const simAppNumber = () => process.env.TWILIO_NUMBER || "+15550000000";

async function simCollection() {
  return (await deps.db()).collection<SimMessage>("sim_messages");
}

export async function saveSimMessage(m: Omit<SimMessage, "createdAt">): Promise<SimMessage> {
  const doc: SimMessage = { ...m, createdAt: deps.now().toISOString() };
  await (await simCollection()).insertOne({ ...doc });
  return doc;
}

/** One phone's thread, oldest first. */
export async function simThread(phone: string, limit = 100): Promise<SimMessage[]> {
  const rows = await (await simCollection())
    .find({ $or: [{ to: phone }, { from: phone }] }, { projection: { _id: 0 } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return rows.reverse();
}
