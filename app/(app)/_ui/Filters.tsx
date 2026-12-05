"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cx } from "./kit";

/** Segmented filter that writes ?key=value (and resets the page). */
export function FilterTabs({ name, options }: { name: string; options: { id: string; label: string; count?: number }[] }) {
  const path = usePathname();
  const params = useSearchParams();
  const current = params.get(name) ?? options[0].id;
  const href = (v: string) => {
    const q = new URLSearchParams(params.toString());
    if (v === options[0].id) q.delete(name);
    else q.set(name, v);
    q.delete("page");
    return `${path}?${q.toString()}`;
  };
  return (
    <div className="inline-flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
      {options.map((o) => (
        <Link
          key={o.id}
          href={href(o.id)}
          scroll={false}
          className={cx(
            "rounded px-3 py-1 text-[13px] font-medium transition-colors",
            current === o.id ? "bg-white text-gray-900 shadow-sm ring-1 ring-gray-200" : "text-gray-600 hover:text-gray-900",
          )}
        >
          {o.label}
          {o.count != null && <span className="tabular ml-1.5 text-gray-400">{o.count}</span>}
        </Link>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const path = usePathname();
  const params = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => {
    const q = new URLSearchParams(params.toString());
    q.set("page", String(p));
    return `${path}?${q.toString()}`;
  };
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  const btn = "inline-flex h-8 items-center rounded-md border border-gray-200 bg-white px-3 text-[13px] font-medium text-gray-700 shadow-sm hover:bg-gray-50";
  return (
    <div className="flex items-center justify-between px-6 py-3 text-[13px] text-gray-500">
      <span className="tabular">
        {from}–{to} of {total.toLocaleString("en-US")}
      </span>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} scroll={false} className={btn}>
            Previous
          </Link>
        ) : (
          <span className={cx(btn, "pointer-events-none opacity-50")}>Previous</span>
        )}
        {page < pages ? (
          <Link href={href(page + 1)} scroll={false} className={btn}>
            Next
          </Link>
        ) : (
          <span className={cx(btn, "pointer-events-none opacity-50")}>Next</span>
        )}
      </div>
    </div>
  );
}
