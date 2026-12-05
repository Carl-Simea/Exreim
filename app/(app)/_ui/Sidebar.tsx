"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Avatar, cx } from "./kit";

const I = (d: ReactNode) => (
  <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

const NAV: { href: string; label: string; icon: ReactNode }[] = [
  { href: "/", label: "Overview", icon: I(<><rect x="3" y="3" width="6" height="6" rx="1" /><rect x="11" y="3" width="6" height="6" rx="1" /><rect x="3" y="11" width="6" height="6" rx="1" /><rect x="11" y="11" width="6" height="6" rx="1" /></>) },
  { href: "/transactions", label: "Transactions", icon: I(<><path d="M4 6h12M4 10h12M4 14h8" /></>) },
  { href: "/reimbursements", label: "Reimbursements", icon: I(<><rect x="2.5" y="5" width="15" height="10" rx="1.5" /><circle cx="10" cy="10" r="2" /></>) },
  { href: "/approvals", label: "Approvals", icon: I(<><path d="M4 10.5l3.5 3.5L16 6" /></>) },
  { href: "/policies", label: "Policies", icon: I(<><path d="M6 3h6l3 3v11H6z" /><path d="M8.5 10h4M8.5 13h4" /></>) },
  { href: "/employees", label: "Employees", icon: I(<><circle cx="8" cy="7" r="3" /><path d="M2.5 16c.8-2.6 3-4 5.5-4s4.7 1.4 5.5 4" /><path d="M13 4.5a2.5 2.5 0 010 5M15 12.5c1.3.6 2.1 1.8 2.5 3.5" /></>) },
  { href: "/settings", label: "Settings", icon: I(<><circle cx="10" cy="10" r="2.5" /><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" /></>) },
];

export default function Sidebar({ company, approvals }: { company: string; approvals: number }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-gray-200 bg-gray-50">
      <div className="flex h-14 items-center gap-2 px-5">
        <span className="grid h-6 w-6 place-items-center rounded bg-brand text-[11px] font-bold text-white">E</span>
        <span className="text-[15px] font-semibold tracking-tight text-gray-900">Exreim</span>
      </div>
      <nav className="flex-1 space-y-0.5 px-3 py-2">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={cx(
              "flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
              active(n.href) ? "bg-brand text-white" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
            )}
          >
            {n.icon}
            <span className="flex-1">{n.label}</span>
            {n.href === "/approvals" && approvals > 0 && (
              <span className={cx("tabular rounded px-1.5 text-xs", active(n.href) ? "bg-white/20 text-white" : "bg-gray-200 text-gray-700")}>{approvals}</span>
            )}
          </Link>
        ))}
      </nav>
      <div className="flex items-center gap-3 border-t border-gray-200 px-5 py-4">
        <Avatar name="Dana Ortiz" size={32} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-900">{company}</p>
          <p className="truncate text-xs text-gray-500">Dana Ortiz · Finance admin</p>
        </div>
      </div>
    </aside>
  );
}
