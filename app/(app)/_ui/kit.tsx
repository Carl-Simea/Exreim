// Shared UI primitives (shadcn/ui-style). Light theme, gray scale + one brand color.
import type { ButtonHTMLAttributes, ReactNode } from "react";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-hover shadow-sm",
  secondary: "border border-gray-200 bg-white text-gray-900 hover:bg-gray-50 shadow-sm",
  ghost: "text-gray-700 hover:bg-gray-100",
  danger: "border border-gray-200 bg-white text-red-700 hover:bg-red-50 shadow-sm",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:pointer-events-none disabled:opacity-50",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-9 px-4 text-sm",
        VARIANT[variant],
        className,
      )}
    />
  );
}

export type BadgeTone = "green" | "amber" | "gray" | "blue" | "red";
const TONE: Record<BadgeTone, string> = {
  green: "bg-green-50 text-green-700 ring-green-600/15",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  gray: "bg-gray-50 text-gray-600 ring-gray-500/15",
  blue: "bg-blue-50 text-blue-700 ring-blue-700/15",
  red: "bg-red-50 text-red-700 ring-red-600/15",
};

export function Badge({ tone = "gray", children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset", TONE[tone])}>
      {children}
    </span>
  );
}

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  paid: { label: "Reimbursed", tone: "green" },
  unsure: { label: "Needs review", tone: "amber" },
  personal: { label: "Personal", tone: "gray" },
  needs_approval: { label: "Pending approval", tone: "blue" },
  rejected: { label: "Rejected", tone: "red" },
  work: { label: "Approved", tone: "blue" },
  new: { label: "Processing", tone: "gray" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: "gray" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const statusLabel = (s: string) => STATUS[s]?.label ?? s;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-lg border border-gray-200 bg-white shadow-sm", className)}>{children}</div>;
}

export function CardHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-gray-200 px-6 py-4">
      <div>
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-gray-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card className="px-6 py-5">
      <p className="text-[13px] font-medium text-gray-500">{label}</p>
      <p className="tabular mt-2 text-2xl font-semibold tracking-tight text-gray-900">{value}</p>
      {sub && <p className="mt-1 text-[13px] text-gray-500">{sub}</p>}
    </Card>
  );
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, align = "left", className }: { children?: ReactNode; align?: "left" | "right"; className?: string }) {
  return (
    <th
      className={cx(
        "h-10 whitespace-nowrap border-b border-gray-200 bg-gray-50 px-4 text-xs font-medium text-gray-500 first:pl-6 last:pr-6",
        align === "right" && "text-right",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, align = "left", className }: { children?: ReactNode; align?: "left" | "right"; className?: string }) {
  return (
    <td className={cx("h-12 border-b border-gray-100 px-4 align-middle text-gray-900 first:pl-6 last:pr-6", align === "right" && "tabular text-right", className)}>
      {children}
    </td>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded bg-gray-100", className)} />;
}

export function Empty({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-full border border-gray-200 bg-gray-50">
        <svg viewBox="0 0 20 20" className="h-5 w-5 text-gray-400" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4" width="14" height="12" rx="2" />
          <path d="M3 8h14" />
        </svg>
      </div>
      <p className="mt-4 text-sm font-medium text-gray-900">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[13px] text-gray-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-gray-200 font-medium text-gray-700"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {initials}
    </span>
  );
}

export function PageBody({ children }: { children: ReactNode }) {
  return <div className="space-y-6 px-8 py-6">{children}</div>;
}
