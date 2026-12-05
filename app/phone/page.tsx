import type { Metadata } from "next";
import { isSimSms, simAppNumber } from "@/lib/notify/sim";
import { deps } from "@/lib/payout/deps";
import PhoneSim from "./PhoneSim";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Phones · Instant Reimbursement" };

const MAYA_ID = "emp_maya";
// seed number, only used if the db can't be read; the real one comes from employees.phone
const MAYA_FALLBACK_PHONE = "+15555550101";

async function mayaPhone(): Promise<string> {
  try {
    const maya = await (await deps.collections()).employees.findOne({ id: MAYA_ID }, { projection: { phone: 1 } });
    return maya?.phone || MAYA_FALLBACK_PHONE;
  } catch {
    return MAYA_FALLBACK_PHONE;
  }
}

export default async function PhonePage() {
  return (
    <PhoneSim
      simOn={isSimSms()}
      appNumber={simAppNumber()}
      employee={{ label: "Maya (employee)", name: "Maya", phone: await mayaPhone() }}
      manager={process.env.MANAGER_PHONE ? { label: "Manager", name: "Manager", phone: process.env.MANAGER_PHONE } : null}
    />
  );
}
