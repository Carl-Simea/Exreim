import type { Metadata } from "next";
import { getCompanyName } from "../_lib/data";
import { Badge, Card, CardHeader, PageBody } from "../_ui/kit";
import TopBar from "../_ui/TopBar";

export const metadata: Metadata = { title: "Settings" };

const INTEGRATIONS: { name: string; purpose: string; env: string }[] = [
  { name: "MongoDB Atlas", purpose: "Database", env: "MONGODB_URI" },
  { name: "Stripe", purpose: "Payouts", env: "STRIPE_SECRET_KEY" },
  { name: "Coinbase CDP", purpose: "USDC payouts", env: "CDP_API_KEY_ID" },
  { name: "Twilio", purpose: "Employee and manager texts", env: "TWILIO_SID" },
  { name: "Google Gemini", purpose: "Policy compiler, receipt reading", env: "GEMINI_API_KEY" },
  { name: "You.com", purpose: "Merchant lookup", env: "YOU_API_KEY" },
  { name: "Cognee", purpose: "Client tagging", env: "COGNEE_API_KEY" },
  { name: "Nimble", purpose: "Hotel and flight market rates", env: "NIMBLE_API_KEY" },
  { name: "Archil", purpose: "Decision snapshots", env: "ARCHIL_API_KEY" },
  { name: "Monk", purpose: "Accounting export, client rebills", env: "MONK_API_KEY" },
  { name: "Oasis", purpose: "Private storage of personal transactions", env: "OASIS_ROFL_URL" },
];

export default async function Settings() {
  const company = await getCompanyName();
  return (
    <>
      <TopBar title="Settings" search={false} range={false} />
      <PageBody>
        <Card>
          <CardHeader title="Company" />
          <dl className="divide-y divide-gray-100 px-6">
            {[
              ["Company name", company],
              ["Auto-approval limit", "$100.00 per transaction"],
              ["Daily payout cap", "$400.00 per employee"],
              ["Default payout method", "Stripe"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between py-3 text-sm">
                <dt className="text-gray-600">{k}</dt>
                <dd className="tabular font-medium text-gray-900">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <CardHeader title="Integrations" description="Integrations without credentials run in test mode." />
          <ul className="divide-y divide-gray-100">
            {INTEGRATIONS.map((i) => (
              <li key={i.name} className="flex items-center justify-between px-6 py-3 text-sm">
                <div>
                  <p className="font-medium text-gray-900">{i.name}</p>
                  <p className="text-[13px] text-gray-500">{i.purpose}</p>
                </div>
                {process.env[i.env] ? <Badge tone="green">Connected</Badge> : <Badge tone="gray">Test mode</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      </PageBody>
    </>
  );
}
