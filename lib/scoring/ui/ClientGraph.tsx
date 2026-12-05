"use client";

import { motion } from "framer-motion";
import { useMemo, useState } from "react";
import type { ClientGraphData } from "../dashboard";
import type { GraphEdge, GraphNode, GraphNodeType } from "../graph";
import { PoweredBy } from "./PoweredBy";

const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

const COLS: { type: GraphNodeType; title: string; max: number }[] = [
  { type: "employee", title: "People", max: 8 },
  { type: "merchant", title: "Where", max: 12 },
  { type: "project", title: "Project", max: 10 },
  { type: "client", title: "Client", max: 10 },
];
const FILL: Record<GraphNodeType, string> = {
  employee: "#d4d4d8",
  merchant: "#71717a",
  project: "#6ee7b7",
  client: "#34d399",
};

const W = 1000;
const ROW = 34;
const PAD_Y = 58;
const X = [120, 380, 610, 800];

type Placed = GraphNode & { x: number; y: number; r: number };

/**
 * Employee → merchant → project → client, sized by billed spend.
 * Data: await getClientGraphData() from lib/scoring/dashboard.
 */
export function ClientGraph({ data }: { data: ClientGraphData }) {
  const [hover, setHover] = useState<string | null>(null);

  const { placed, edges, height } = useMemo(() => {
    const maxAmt = Math.max(1, ...data.graph.nodes.map((n) => n.amount));
    const placed = new Map<string, Placed>();
    let rows = 0;
    COLS.forEach((col, ci) => {
      const ns = data.graph.nodes
        .filter((n) => n.type === col.type && (n.amount > 0 || col.type === "employee"))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, col.max);
      rows = Math.max(rows, ns.length);
      ns.forEach((n, i) => placed.set(n.id, { ...n, x: X[ci], y: PAD_Y + i * ROW, r: 4 + 7 * Math.sqrt(n.amount / maxAmt) }));
    });
    const edges = data.graph.edges.filter((e) => e.type !== "met_with" && placed.has(e.source) && placed.has(e.target));
    return { placed, edges, height: PAD_Y + Math.max(1, rows) * ROW };
  }, [data]);

  const maxEdge = Math.max(1, ...edges.map((e) => e.amount));
  const lit = (e: GraphEdge) => !hover || e.source === hover || e.target === hover;
  const clients = data.graph.nodes.filter((n) => n.type === "client" && n.amount > 0).length;

  return (
    <div className="rounded-2xl bg-white/[0.02] p-5 ring-1 ring-inset ring-white/[0.07]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-zinc-200">Billable to clients</h3>
          <p className="mt-0.5 text-[12.5px] text-zinc-500">
            <span className="tabular-nums text-zinc-300">{usd(data.graph.billedTotal)}</span> auto-tagged across{" "}
            <span className="tabular-nums">{clients}</span> client{clients === 1 ? "" : "s"}
            {data.source === "demo" ? " · demo data" : ""}
          </p>
        </div>
        <PoweredBy data={data.poweredBy} />
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${height}`} className="min-w-[640px]" role="img" aria-label="Graph of who spent where, for which client">
          {COLS.map((c, i) => (
            <text key={c.type} x={X[i]} y={18} textAnchor="middle" className="fill-zinc-600 text-[11px] uppercase tracking-[0.12em]">
              {c.title}
            </text>
          ))}

          {edges.map((e, i) => {
            const a = placed.get(e.source)!;
            const b = placed.get(e.target)!;
            const mid = (a.x + b.x) / 2;
            return (
              <motion.path
                key={`${e.source}-${e.target}-${e.type}`}
                d={`M${a.x + a.r},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x - b.r},${b.y}`}
                fill="none"
                stroke={e.type === "project_of" ? "#34d399" : "#a1a1aa"}
                strokeWidth={1 + 5 * Math.sqrt((e.amount || maxEdge * 0.15) / maxEdge)}
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: lit(e) ? 0.35 : 0.06 }}
                transition={{ duration: 0.9, delay: Math.min(i * 0.015, 0.6), ease: [0.16, 1, 0.3, 1] }}
              >
                <title>{e.amount ? `${usd(e.amount)} · ${e.count} charge${e.count === 1 ? "" : "s"}` : e.type.replace("_", " ")}</title>
              </motion.path>
            );
          })}

          {[...placed.values()].map((n) => {
            const anchor = n.type === "employee" ? "end" : n.type === "client" ? "start" : "middle";
            const dx = n.type === "employee" ? -n.r - 8 : n.type === "client" ? n.r + 8 : 0;
            const dy = n.type === "employee" || n.type === "client" ? 4 : -n.r - 6;
            const dim = hover && hover !== n.id && !edges.some((e) => (e.source === hover && e.target === n.id) || (e.target === hover && e.source === n.id));
            return (
              <g
                key={n.id}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                className="cursor-default"
                opacity={dim ? 0.3 : 1}
                style={{ transition: "opacity 200ms" }}
              >
                <motion.circle
                  cx={n.x}
                  cy={n.y}
                  r={n.r}
                  fill={FILL[n.type]}
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", stiffness: 260, damping: 22 }}
                />
                <text
                  x={n.x + dx}
                  y={n.y + dy}
                  textAnchor={anchor}
                  className="fill-zinc-300 text-[12px]"
                  stroke="#0b0c0d"
                  strokeWidth={4}
                  paintOrder="stroke"
                  strokeLinejoin="round"
                >
                  {n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label}
                </text>
                <title>{n.amount ? `${n.label} · ${usd(n.amount)}` : n.label}</title>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
