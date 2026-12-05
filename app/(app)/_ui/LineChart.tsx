import { usd } from "@/lib/format";

/** Plain SVG line chart: daily reimbursed amount. No dependencies. */
export default function LineChart({ data }: { data: { day: string; amount: number }[] }) {
  const W = 800;
  const H = 220;
  const P = { l: 56, r: 16, t: 16, b: 28 };
  const max = Math.max(10, ...data.map((d) => d.amount));
  const nice = Math.ceil(max / Math.pow(10, Math.floor(Math.log10(max)))) * Math.pow(10, Math.floor(Math.log10(max)));
  const x = (i: number) => P.l + (i / Math.max(1, data.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / nice) * (H - P.t - P.b);
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.amount).toFixed(1)}`).join("");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * nice);
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full" role="img" aria-label="Reimbursed per day">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#f3f4f6" />
          <text x={P.l - 8} y={y(t) + 4} textAnchor="end" className="fill-gray-400 text-[11px] tabular-nums">
            {usd(t).replace(/\.00$/, "")}
          </text>
        </g>
      ))}
      {data.map((d, i) =>
        i % labelEvery === 0 || i === data.length - 1 ? (
          <text key={d.day} x={x(i)} y={H - 8} textAnchor="middle" className="fill-gray-400 text-[11px]">
            {new Date(d.day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </text>
        ) : null,
      )}
      <path d={path} fill="none" stroke="#1e3a8a" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {data.map((d, i) => (
        <circle key={d.day} cx={x(i)} cy={y(d.amount)} r="2.5" fill="#1e3a8a">
          <title>{`${d.day}: ${usd(d.amount)}`}</title>
        </circle>
      ))}
    </svg>
  );
}
