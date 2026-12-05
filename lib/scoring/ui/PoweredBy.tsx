import type { PoweredBy as PoweredByData } from "../cards";

const DOT: Record<PoweredByData["sponsor"], string> = {
  "You.com": "bg-violet-400",
  MongoDB: "bg-emerald-400",
  Cognee: "bg-sky-400",
  "Google Gemini": "bg-blue-400",
};

/** "Powered by <sponsor>" pill. `live=false` means the adapter ran on its mock (no API key) and says so. */
export function PoweredBy({ data, className = "" }: { data: PoweredByData; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium tracking-wide text-zinc-400 ring-1 ring-inset ring-white/10 ${className}`}
      title={data.live ? `${data.sponsor} live` : `${data.sponsor} demo mode: no API key set`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[data.sponsor]} ${data.live ? "" : "opacity-40"}`} />
      {data.label}
      {!data.live && <span className="text-zinc-600">· demo</span>}
    </span>
  );
}
