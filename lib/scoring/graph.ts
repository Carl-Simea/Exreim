// Employee <-> client <-> project <-> merchant graph, built from scored charges + calendars.
// Code builds it (deterministic, auditable); Cognee stores it as long-term memory (lib/sponsors/cognee.ts).
import { clientIn, projectFor } from "./clients";
import type { ScoreResult, ScoringContext, Transaction } from "./types";

export type GraphNodeType = "employee" | "client" | "project" | "merchant";
export type GraphEdgeType = "met_with" | "spent_at" | "billed_to" | "project_of";

export type GraphNode = { id: string; type: GraphNodeType; label: string; amount: number; count: number };
export type GraphEdge = { source: string; target: string; type: GraphEdgeType; amount: number; count: number };
export type ClientGraph = { nodes: GraphNode[]; edges: GraphEdge[]; billedTotal: number; generatedAt: string };

export type GraphInput = {
  employees: { id: string; name: string; context: ScoringContext }[];
  scored: { tx: Transaction; result: ScoreResult }[];
};

const nid = (type: GraphNodeType, label: string) => `${type}:${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export function buildClientGraph(input: GraphInput): ClientGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const node = (type: GraphNodeType, label: string) => {
    const id = nid(type, label);
    if (!nodes.has(id)) nodes.set(id, { id, type, label, amount: 0, count: 0 });
    return nodes.get(id)!;
  };
  const edge = (source: string, target: string, type: GraphEdgeType, amount = 0) => {
    const k = `${source}>${target}>${type}`;
    const e = edges.get(k) ?? { source, target, type, amount: 0, count: 0 };
    e.amount = Math.round((e.amount + amount) * 100) / 100;
    e.count++;
    edges.set(k, e);
  };

  const names = new Map(input.employees.map((e) => [e.id, e.name]));
  // who meets which clients (from calendars), even with no spend yet
  for (const emp of input.employees) {
    for (const ev of emp.context.calendarEvents) {
      const c = clientIn(ev.title, emp.context);
      if (!c) continue;
      const en = node("employee", emp.name);
      const cn = node("client", c.name);
      edge(en.id, cn.id, "met_with");
      const pn = node("project", projectFor(c).project);
      edge(pn.id, cn.id, "project_of");
    }
  }

  let billedTotal = 0;
  for (const { tx, result } of input.scored) {
    const b = result.billable;
    // only what will actually be invoiced; suggestions wait for a human
    if (!b || !b.autoBill || result.tier !== "work") continue;
    const en = node("employee", names.get(tx.employeeId) ?? tx.employeeId);
    const mn = node("merchant", result.merchant.name);
    const pn = node("project", b.project);
    const cn = node("client", b.client);
    for (const n of [en, mn, pn, cn]) {
      n.amount = Math.round((n.amount + tx.amount) * 100) / 100;
      n.count++;
    }
    edge(en.id, mn.id, "spent_at", tx.amount);
    edge(mn.id, pn.id, "billed_to", tx.amount);
    edge(pn.id, cn.id, "project_of");
    billedTotal += tx.amount;
  }

  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    billedTotal: Math.round(billedTotal * 100) / 100,
    generatedAt: new Date().toISOString(),
  };
}

/** Plain-language facts for Cognee's knowledge graph ("Maya Chen spent $186.40 at Kokkari for the Acme project"). */
export function graphFacts(g: ClientGraph): string[] {
  const label = new Map(g.nodes.map((n) => [n.id, n.label]));
  return g.edges.map((e) => {
    const s = label.get(e.source) ?? e.source;
    const t = label.get(e.target) ?? e.target;
    const money = e.amount ? ` ($${e.amount.toFixed(2)} over ${e.count} charge${e.count === 1 ? "" : "s"})` : "";
    switch (e.type) {
      case "met_with":
        return `${s} meets with client ${t}.`;
      case "spent_at":
        return `${s} spent at ${t} for client work${money}.`;
      case "billed_to":
        return `Charges at ${s} are billed to ${t}${money}.`;
      case "project_of":
        return `${s} is a project for client ${t}.`;
    }
  });
}
