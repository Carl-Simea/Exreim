import { Suspense } from "react";
import { countApprovals, getCompanyName } from "./_lib/data";
import LiveRefresh from "./_ui/LiveRefresh";
import Sidebar from "./_ui/Sidebar";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [company, approvals] = await Promise.all([getCompanyName(), countApprovals()]);
  return (
    <div className="flex min-h-screen bg-white text-gray-900">
      <Sidebar company={company} approvals={approvals} />
      <div className="min-w-0 flex-1">
        <Suspense>{children}</Suspense>
      </div>
      <LiveRefresh />
    </div>
  );
}
