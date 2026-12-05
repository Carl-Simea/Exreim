// Display helpers shared by every screen. Money is always $1,234.56, time is always relative.

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function usd(n: number): string {
  return USD.format(Number.isFinite(n) ? n : 0);
}

export function timeAgo(iso: string | number | Date, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.round((now - t) / 1000);
  if (s < 0) {
    const a = -s;
    if (a < 60) return `in ${a}s`;
    if (a < 3600) return `in ${Math.round(a / 60)}m`;
    return `in ${Math.round(a / 3600)}h`;
  }
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? "yesterday" : `${d}d ago`;
}

export function duration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0ms";
  if (seconds < 1) return `${Math.max(1, Math.round(seconds * 1000))}ms`;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

export function clockTime(iso: string, timeZone = "America/New_York"): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
}
