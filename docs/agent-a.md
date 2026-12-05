# agent A: setup, database, dashboard, integration

## What A owns

- Next.js scaffold, `package.json` (only A edits it), `lib/db.ts`, `lib/types.ts`, `lib/seed.ts`
- dashboard (`app/page.tsx`, `app/components/*`): live feed / approvals / employee tabs, stat cards, demo reset, simulate day
- live updates: MongoDB change streams -> `/api/stream` (SSE), polling fallback (`lib/sponsors/mongodb-live.ts`)
- `scripts/e2e.ts` (seed -> charge -> score -> text -> Y -> receipt -> payout -> dashboard -> approvals)
- `scripts/dataset/` (eval dataset for B, see below)
- integrator: merges agent-b/c/d into agent-a every 30 min, keeps tsc / lint / tests / build / e2e green

## Dataset (`npm run dataset`)

Writes to its own db (`reimburse_dataset`, override with `--db`) so it never touches the demo db.
`--dry` generates and prints a summary only.

- 1 company, 25 employees (NYC 10, Chicago 8, SF 7) with roles, homes, work hours, time zones
- 90 days, ~4.9k charges with messy descriptors (`UBER* TRIP H12L44M3`, `SQ *SWEETGREEN 0221`) and card-network categories
- `label` (work/personal) on every charge, plus `scenario` explaining why it was generated
- calendar: client dinners/lunches/coffees, trips, team offsites, all aligned with the work charges
- receipts with line items: mixed baskets (Amazon, CVS) and alcohol on client dinners
- Y/N feedback on ~25% of ambiguous charges, 2% deliberately wrong
- traps: personal shopping on work trips, personal vacations that look like trips, late-night delivery when working late
- indexes for dashboard/eval queries, plus the `merchant_name_vector` Atlas vector index on `merchants` (skipped on local mongod)

B's eval: `MONGODB_URI=<cluster>/reimburse_dataset npx tsx scripts/eval/mongo.ts --json eval-atlas.json`
Local run (2026-12-05): 4,859 charges, work precision 97.0%, unsure 12.6%, p50 1.2ms.

## Merge log

- 2026-12-05: merged agent-b (dataset fields, ScoreBars / MerchantSourceCard / ClientGraph mounted: tap a feed row for the breakdown, graph lazy-loads under the feed)
- 2026-12-05: merged agent-b (v3 signals: ship-to, repeat purchase, role, gift guard), agent-c (DEMO_MODE, latency marks, LatencyPanel, checkout cart as receipt), agent-d (Nimble hotel/flight fairness check).
  Fixed:
  - regenerated the policy sandbox bundle (conflict)
  - C's "unsure texts the work check" fixture: a located meeting now scores work under B's weights, so the fixture meeting has no location
  - retuned the sim day so Sweetgreen (candidate lunch, invite with no room) and Lyft (after the team dinner) land in B's narrower unsure band; `CalendarEvent.location` is now optional
  - e2e receipt loop now stubs the media download too
  - mounted C's LatencyPanel on the feed (server data + change stream instead of its 3s poll); `timings` added to the change stream and the demo reset
  - open for B: Jordan's $79 Amtrak at Penn Station, leaving for the Boston trip, scores personal ("Boston QBR 188 mi away"); departure charges at the home station should count toward the trip
- 2026-12-05: agent A sponsor work
  - MongoDB time-series: `charge_events` gets scored/paid points (charge route via `after()`, `markPaid`), backfilled on seed, 3-week activity chart on the feed
  - Coder: `coder/main.tf` (full stack + governed scoring-agent mode), README section. Not `terraform validate`d here: running a downloaded terraform binary was blocked in this environment
  - Oasis: personal charges stored redacted + sealed per employee (`lib/sponsors/oasis.ts`), ROFL enclave service in `rofl/`, lock UI in the employee view, e2e step 9. Charge route now inserts the tx row after scoring (C: so a personal charge never lands in the clear)
  - docs/sponsors.md: overview table, A's sections (MongoDB live/time-series, Oasis, Coder), and drafts of Nimble + Archil for D to correct
  - README rewritten: setup, scripts, env vars, Vercel, Coder
