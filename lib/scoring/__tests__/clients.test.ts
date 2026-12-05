import { test } from "node:test";
import assert from "node:assert/strict";
import { extractClient } from "../clients";
import { scoreTransaction } from "../index";
import type { ScoringContext, Transaction } from "../types";

test("client names come out of calendar titles; internal meetings don't", () => {
  const cases: [string, string | null][] = [
    ["Acme client dinner", "Acme"],
    ["Dinner w/ Brightline Capital", "Brightline Capital"],
    ["Lunch w/ Acme Health (Dana Ruiz)", "Acme Health"],
    ["Onsite: Northwind HQ workshop", "Northwind"],
    ["Client lunch: Harbor Mutual", "Harbor Mutual"],
    ["Midway Logistics QBR", "Midway Logistics"],
    ["Architecture review", null],
    ["1:1 lunch w/ Alex (new hire onboarding)", null],
    ["DevOpsDays San Diego - Day 1", null],
    ["Sprint planning", null],
  ];
  for (const [title, want] of cases) assert.equal(extractClient(title)?.name ?? null, want, title);
});

test("registry aliases win and carry the project name", () => {
  const c = extractClient("Dinner with ACME folks", [{ name: "Acme Corp", aliases: ["ACME"], project: "Acme rollout" }]);
  assert.equal(c?.name, "Acme Corp");
  assert.equal(c?.project, "Acme rollout");
});

const SF = { lat: 37.7897, lng: -122.3942 };
const ctx: ScoringContext = {
  office: { ...SF, workHours: { start: 9, end: 18 }, timeZone: "America/Los_Angeles" },
  trips: [],
  feedback: [],
  calendarEvents: [{ title: "Acme client dinner", start: "2026-12-02T19:00:00-08:00", end: "2026-12-02T21:00:00-08:00", lat: 37.7968, lng: -122.3995 }],
  receipts: [{ merchant: "Kokkari Estiatorio", amount: 86, timestamp: "2026-12-03T04:00:00Z" }],
};
const tx = (o: Partial<Transaction>): Transaction => ({
  id: "x", employeeId: "e1", merchant: "KOKKARI ESTIATORIO", category: "Restaurants", amount: 86,
  timestamp: "2026-12-02T19:40:00-08:00", lat: 37.7972, lng: -122.3999, status: "new", ...o,
});

test("Acme dinner -> auto-billed to the Acme project", () => {
  const r = scoreTransaction(tx({}), ctx);
  assert.equal(r.tier, "work");
  assert.deepEqual(
    { client: r.billable?.client, project: r.billable?.project, via: r.billable?.via, autoBill: r.billable?.autoBill },
    { client: "Acme", project: "Acme project", via: "calendar", autoBill: true }
  );
});

test("personal charges are never tagged billable", () => {
  const r = scoreTransaction(tx({ merchant: "SAFEWAY #1234", category: "Grocery Stores", timestamp: "2026-12-06T11:00:00-08:00" }), ctx);
  assert.equal(r.tier, "personal");
  assert.equal(r.billable, undefined);
});

test("rebill tag matches agent C's contract; suggestions never bill", async () => {
  const { toRebillTag } = await import("../billing");
  const r = scoreTransaction(tx({}), ctx);
  const tag = toRebillTag(r.billable);
  assert.deepEqual(tag, {
    clientId: "client_acme",
    clientName: "Acme",
    projectId: "project_acme-project",
    projectName: "Acme project",
    source: "cognee",
    confidence: 0.95,
    evidence: 'during "Acme client dinner"',
  });
  assert.equal(toRebillTag({ client: "Acme", project: "Acme project", via: "history", evidence: "x", confidence: 0.5, autoBill: false }), null);
});
