# Sponsors

One section per sponsor: what it does in the app, where the code lives, and why it's not a token integration.
Each adapter lives in `lib/sponsors/<name>.ts` and falls back to a realistic mock when keys are missing.

| sponsor | owner | where you see it | adapter |
| --- | --- | --- | --- |
| MongoDB Atlas | A + B | live dot, activity chart, merchant card | `lib/sponsors/mongodb-live.ts`, `lib/sponsors/mongodb.ts` |
| Oasis | A | employee view: "Private, never shared" | `lib/sponsors/oasis.ts`, `rofl/` |
| Coder | A | one-click workspace, scorer metrics in Coder UI | `coder/main.tf` |
| Google Gemini | B + D | explanations, receipt vision, policy compiler | `lib/sponsors/gemini.ts` |
| You.com | B | merchant source card | `lib/sponsors/youcom.ts` |
| Cognee | B | "Billable to clients" graph | `lib/sponsors/cognee.ts` |
| Nimble | D | policy page fairness line, per diem | `lib/sponsors/nimble.ts` |
| Archil | D | backtest page | `lib/sponsors/archil.ts` |
| Monk | C | money flow panel, rebills | `lib/sponsors/monk.ts` |

## MongoDB Atlas: live dashboard + time-series (agent A)

**What it does here.** MongoDB is the system of record, and agent A uses two features on top of it:

- **Change streams.** `/api/stream` opens one db-level change stream over `transactions`, `decisions`, `payouts`,
  `messages`, `rebills` and `timings`, and forwards each change to the browser as a server-sent event. The dashboard
  re-renders the moment a charge is scored or paid, with no polling. Each SSE connection lives ~50s (serverless-safe)
  and the browser reconnects on its own. On a standalone mongod it falls back to a 2s poll, and the live dot says so.
- **Time-series collection.** `charge_events` (`timeField: at`, `metaField: meta`, granularity seconds, 120-day TTL)
  gets one point per scored charge and one per payout. The 3-week activity chart is a single `$dateTrunc` aggregation
  over it. Writes happen after the response (`after()`), so analytics never slow a charge. `transactions` stays a
  regular collection on purpose: statuses change, and change streams can't watch time-series collections.
- **Eval dataset.** `npm run dataset` writes 25 employees, 90 days and ~4.9k labeled charges (messy descriptors,
  calendar, receipts with line items and alcohol, Y/N history) plus the dashboard indexes and the
  `merchant_name_vector` Atlas Vector Search index that agent B queries.

**Where it's visible.** The green **Live** dot next to the title (hover: "Streaming from MongoDB Atlas change
streams"), and the 3-week activity chart on the live feed with a **by MongoDB time-series** badge.

**Files.** `lib/sponsors/mongodb-live.ts`, `app/api/stream/route.ts`, `app/components/ActivityChart.tsx`,
`lib/db.ts` (serverless-safe cached client), `scripts/dataset/`.

**Keys.** `MONGODB_URI`. Required: it's the database. Any Atlas tier is a replica set, so change streams work.

**Screenshot spot.** Dashboard top: click **Simulate day** and capture the feed filling while the Live dot pulses,
plus the activity chart with a tooltip open.

**Why it's unique.** The demo's whole feel ("paid back in seconds, and you watch it happen") is the database
pushing to the browser. No message queue, no websocket server: Atlas is the event bus.

## Oasis: private scoring for personal charges (agent A)

**What it does here.** A company card sees personal spend too, but the company only needs to know a charge
*isn't* work, not where you were or what you bought. So when the scorer says **personal**:

1. With `OASIS_ROFL_URL` set, the charge is scored inside our **Oasis ROFL app**: a container in an Intel TDX
   TEE whose image is registered on Sapphire.
2. Merchant, location, reason and signals are sealed with AES-256-GCM under a per-employee key
   (`sealing-v1:<employeeId>`) that `rofl-appd` only hands to attested instances of that app. A sha256 commitment
   lets the employee later prove what was sealed.
3. The company database gets a redacted row: amount and date only, which are on the card statement anyway.
   Merchant becomes "Personal purchase", location is zeroed, and the decision has no reason or signals. The raw
   row is never inserted, so it isn't in the oplog or the change stream either.
4. The employee can open their own charge. The company views can't.

We picked ROFL over a Sapphire contract because the scorer is TypeScript with a few KB of context per charge. ROFL runs
that container unchanged inside the TEE and gives it keys, while a Solidity rewrite would mean gas for every charge.

**Where it's visible.** Employee view: personal rows show a lock, **Private charge** and a violet
**Private, never shared** pill. "Only you can see this. Show" unseals it in place, with "sealed by ROFL TDX ·
rofl1…" and the commitment. The company feed shows the same rows locked and not expandable, and both carry a
**by Oasis** badge ("mock" without an enclave).

**Files.** `lib/sponsors/oasis.ts` (adapter, redaction, unseal), `lib/sponsors/oasis-seal.ts` (crypto shared with
the enclave), `rofl/` (enclave service, Dockerfile, compose, manifest, deploy steps), wired into
`app/api/charge/route.ts` and `lib/seed.ts`. Tests: `lib/sponsors/__tests__/oasis.test.ts`, e2e step 9.

**Keys.** `OASIS_ROFL_URL` (+ `OASIS_ROFL_APP_ID`, `OASIS_EMPLOYEE_TOKEN_SECRET`). Without them the same flow seals
locally with an HKDF key from `OASIS_SEAL_SECRET` and the badge says mock. The enclave path was tested end to end
against a local stand-in for `rofl-appd`, not yet on a live testnet machine.

**Screenshot spot.** Employee view → Priya → a locked "Private charge" row next to an opened one.

**Why it's unique.** It's a guarantee employees can check, and it builds trust in an AI that reads their card
feed. Limits we're upfront about: amount and date stay visible, and in ROFL mode the app scores against redacted
history (see `rofl/README.md`).

## Coder: governed workspaces (agent A)

**What it does here.** `coder/main.tf` is a workspace template for the whole stack:
- Node 22 with the repo at any branch
- a private MongoDB 7 replica set, so change streams work like Atlas
- the demo db seeded and `next dev` exposed as the **Dashboard** app
- VS Code in the browser

Switch **mode** to **Governed scoring agent** and the workspace instead runs agent B's scorer over the 4.9k-charge
dataset, then posts work precision, unsure rate and p50 latency as live workspace metadata.

**Where it's visible.** The Coder dashboard: the workspace card with the **Dashboard** app button, and the
"Scorer: work precision" metadata row.

**Files.** `coder/main.tf`, README "Coder" section.

**Keys.** None. Sponsor keys are optional ephemeral parameters that live in the workspace env, never on a laptop
or in the repo.

**Screenshot spot.** Coder workspace page in scoring-agent mode with the precision metadata filled in.

**Why it's unique.** An agent that moves money should be evaluated somewhere isolated, auditable and capped.
Every eval number ties back to a branch, a template version and an audit-log entry, and runs the same code path
as `/api/charge`. Not validated with `terraform validate` in this environment; check with
`coder templates push` before the demo.

## Nimble (agent D)

<!-- agent D: written by A from lib/sponsors/nimble.ts, correct anything that's off -->

**What it does here.** Pulls live GSA per diem rates (and hotel/flight market prices for the fairness check)
through Nimble's web data API, cached in MongoDB for 7 days. Code parses the numbers, with no LLM, and rejects
anything outside sane ranges. Travel caps follow the real rate for that city and year.

**Where it's visible.** Policy page: per diem rates and the fairness line on hotel/flight rules.

**Files.** `lib/sponsors/nimble.ts`, `lib/policy/market.ts`, `app/policy/_components/FairnessLine.tsx`.

**Keys.** `NIMBLE_API_KEY` (`NIMBLE_BASE_URL`, `GSA_API_KEY`). Falls back to the built-in table in
`lib/policy/cities.ts`.

**Screenshot spot.** Policy page fairness line next to a lodging rule.

## Archil (agent D)

<!-- agent D: written by A from lib/sponsors/archil.ts, correct anything that's off -->

**What it does here.** Receipt images live on an Archil disk, and policy backtests run inside Archil's serverless
exec: a sandbox with the disk mounted, running a hashed, generated policy runner bundle. A policy change gets
replayed over past charges before it goes live.

**Where it's visible.** The backtest page.

**Files.** `lib/sponsors/archil.ts`, `lib/policy/sandbox/`, `app/backtest/`.

**Keys.** `ARCHIL_API_KEY`, `ARCHIL_DISK_ID` (`ARCHIL_REGION`, `ARCHIL_BASE_URL`, `ARCHIL_EXEC_IMAGE`). Falls back
to running the same bundle in process.

**Screenshot spot.** Backtest results for a tightened meals cap.


## Monk (agent C)

**What it does here.** Monk is AI accounts receivable for finance teams. We use it for both sides of the money:

1. **Money back in (AR).** When a reimbursed charge belongs to a client, we immediately raise a **client rebill
   invoice** in Monk: *"paid Maya $86.00 → invoice Northwind $86.00"*. The invoice covers exactly what we paid out,
   so policy exclusions (alcohol, over-cap amounts) are never passed on to the client. It has net-30 terms, a stable
   number (`RB-20261202-7F3A9C`), the receipt flag, and the evidence for why it's billable.
2. **Money out (AP).** Every payout also syncs to Monk as a payable finance-ops record, so finance never re-keys
   anything.

**How a charge becomes billable.** In order:
- Cognee's knowledge graph tag (agent B writes `decisions.billable`, e.g. Maya ↔ Acme rollout ↔ Uber).
- A manual tag from the dashboard (`POST /api/rebill`).
- A calendar match: a charge during "Dinner w/ Northwind exec team" is billable to Northwind.

Tags under 60% confidence never invoice a customer. Tagging a charge after it's paid rebills it then. Tagging it
before payment rebills it the moment it's paid.

**Where it's visible.** The **Money out, money back in** panel (`app/components/MoneyFlowPanel.tsx`, live on `/rebills`
and droppable into the dashboard). It shows:
- paid to employees vs rebilled to clients, with animated counters
- the recovery rate and net cost
- per-client totals
- each payout next to its invoice, with a **Powered by Monk** badge

**Files**
- `lib/sponsors/monk.ts`: adapter. Zod-validated `MonkInvoice` (AR) and `MonkRecord` (AP), bearer auth,
  `Idempotency-Key`, retries on 429/5xx, never throws.
- `lib/payout/rebill.ts`: rebill orchestration, one invoice per payout (unique index), money-flow summary.
- `lib/payout/billable.ts`: billable tag contract + calendar fallback.
- `app/api/rebill/route.ts`: `GET` summary, `POST` manual tag.
- `lib/payout/__tests__/rebill.test.ts`: 12 tests (calendar/Cognee/manual tags, idempotency, live retries,
  failures not counted as recovered).

**Keys.**
- Live: `MONK_API_KEY` plus `MONK_AR_INVOICE_URL` (invoices) and `MONK_EXPORT_URL` (payables). These are the endpoints
  from your Monk workspace.
- Mock: without keys, the identical validated payloads are stored in Mongo (`monk_invoices`, `monk_exports`), and the
  badge shows "demo".
- We couldn't verify a public write API for Monk (their documented MCP server is read-only), so endpoints are
  configured rather than hardcoded.

**Why it's unique.** Most expense tools stop at "employee got paid". This closes the loop on the money: the same
moment a client expense is reimbursed, the client is billed for it. The dashboard shows the company's real net cost,
not just its spend.

**Screenshot.** `docs/screenshots/monk-rebills.png` (desktop), `docs/screenshots/monk-rebills-mobile.png`.

![Monk rebills](screenshots/monk-rebills.png)

## MongoDB Atlas Vector Search (agent B)

**What it does here.** Card descriptors are mangled: `WHOLEFDS SFO 10234`, `TST* BLUE BOTTLE COFFE`. We embed every
known merchant name as a 256-dim character-trigram vector and match new descriptors with `$vectorSearch`. Trigrams beat
semantic embeddings for this, because abbreviations share letters, not meaning. Matches (with similarity) and You.com
results are cached in a `merchant_cache` collection, so each descriptor is resolved once.

**Where it's visible.** The merchant source card shows "Matched a known merchant (92% similar)" with a
**Powered by MongoDB Atlas Vector Search** badge.

**Files.** `lib/sponsors/mongodb.ts` (embedding, `findSimilarMerchant`, `syncMerchantVectors` creates the index),
`lib/scoring/merchant.ts`.

**Keys.** `MONGODB_URI`. Without it, the identical cosine search runs in memory over the built-in merchant table, and
the badge shows "demo".

**Why it's unique.** It isn't vector search for a chatbot: it's fuzzy entity resolution on payment data, which is what
makes every later signal (merchant type, past answers, receipts) line up.

## You.com (agent B)

**What it does here.** Merchants nobody has seen before (`SQ *LUCKY DUMPLING HS`) get searched. The top results give
the real name and category ("restaurant: dining menu, lunch and dinner"), which feeds the merchant-type signal.

**Where it's visible.** The **merchant source card**: `SQ *LUCKY DUMPLING HS → Lucky Dumpling HS, restaurant, 0.4 mi
from office`, the snippet, a "View source ↗" link, and a **Powered by You.com** badge.

**Files.** `lib/sponsors/youcom.ts` (zod-validated, retries on 429/5xx, 4 s timeout),
`lib/scoring/cards.ts`, `lib/scoring/ui/MerchantSourceCard.tsx`.

**Keys.** `YOU_API_KEY` (optional `YOU_API_URL`). Without it, a keyword mock returns a plausible category. The link
goes to a real you.com search for the descriptor, and the badge shows "demo".

**Why it's unique.** Web search as a data-cleaning step inside a money decision, with the source shown to the employee,
not hidden.

## Cognee (agent B)

**What it does here.** Two memories:
1. **Habits.** Every Y/N answer is stored per employee and merchant. Three consistent answers move future charges
   there straight to work (or personal), but only for charges sized like the approved ones.
2. **Knowledge graph.** Employee ↔ merchant ↔ project ↔ client. Charges matched to a client calendar event, or to a
   trip that was all for one client, are auto-tagged to that client's project ("Acme dinner → Acme project"). The facts
   are pushed into Cognee and cognified.

The tag goes to `decisions.billable` in agent C's Monk rebill shape. Code decides the tag. Cognee is memory, never the
thing that bills.

**Where it's visible.** The **Billable to clients** graph (people → where → project → client, sized by spend) with a
**Powered by Cognee** badge. The "Your past answers" bar in the score breakdown.

**Files.** `lib/sponsors/cognee.ts`, `lib/scoring/memory.ts`, `lib/scoring/clients.ts`, `lib/scoring/graph.ts`,
`lib/scoring/billing.ts`, `lib/scoring/ui/ClientGraph.tsx`.

**Keys.** `COGNEE_API_KEY` (optional `COGNEE_API_URL`). Without it, habits are stored in Mongo (or in-process), the
graph is still built from code, and the badge shows "demo".

**Why it's unique.** The graph turns "was this work?" into "who pays for this?". It's the link that lets agent C
invoice clients automatically.

## Google Gemini (agent B part; agent D owns receipt vision and the policy compiler)

**What it does here.** For **unsure** charges only, Gemini rewrites the evidence into one friendly sentence for the
"was this for work?" text. Its output is zod-validated JSON with a length cap. It never sees or changes the score,
tier or amount.

**Files.** `lib/sponsors/gemini.ts` (shared adapter, mock when `GEMINI_API_KEY` is missing), `lib/scoring/explain.ts`.

**Screenshot.** `docs/screenshots/agent-b-dashboard.png`

![agent B dashboard pieces](screenshots/agent-b-dashboard.png)

## Gemini (agent D)

**What it does here.** Two jobs, and in neither one does the model decide money:

1. **Policy compiler.** A finance lead writes the policy in plain English ("Meals up to $75 a day, no alcohol. Flights and
   hotels must be within 25% of the market price."). Gemini turns it into typed rules: category caps, per diem,
   banned items, weekend and receipt rules, market check. Zod validates the output, a deterministic linter adds
   ambiguity warnings ("hotel limit doesn't say per night"), and a local parser takes over if Gemini is down.
2. **Receipt vision with bounding boxes.** Gemini reads every line of a receipt photo *and where it sits*
   (`box_2d`). The policy engine decides each line, and the photo comes back outlined: green is paid, red is cut
   (with the reason, e.g. "tobacco is never reimbursed"), amber is held. Tax and tip are spread across lines in code.

**Where it's visible.**
- `/policy`: English on the left, compiled rule cards on the right, with warnings pinned to the card they're about.
- `/policy/receipt`: scan a receipt (phone camera works) and see the boxes drawn over the photo, then the
  "$36.32 of $56.87 reimbursed" breakdown.
- **Powered by Gemini** badges on both pages.

**Files.**
- `lib/policy/compile.ts`, `lib/policy/gemini.ts` (JSON mode, temp 0, retries), `lib/policy/lint.ts`,
  `lib/policy/local-compile.ts` (fallback parser).
- `lib/policy/receipt.ts` (vision + `box_2d` validation), `lib/policy/verdicts.ts`.
- `app/policy/receipt/*`.

**Keys.** `GEMINI_API_KEY` (optional `GEMINI_MODEL`, default `gemini-2.5-flash`). Without it, the policy compiles
with the local parser, and the receipt page uses a code-drawn CVS receipt with exact boxes. Badges show "mock".

**Why it's unique.** Vision usually stops at "here's the text". We use the geometry: every dollar that was cut is
pointed at on the receipt itself, so an employee sees *why* they got $36.32 back, line by line.

## Nimble (agent D)

**What it does here.** Live market data for two checks:

1. **Fairness check (hotels and flights).** For a hotel night or a flight, Nimble renders a public travel search for
   that city/route and date. Code pulls every price off the page and takes a trimmed median, with sanity bounds
   and a minimum sample size. The engine then compares: *"paid $312/night, market $289, +8%, within policy"*, or
   it holds the charge when it's more than the policy's market percentage (default 25%) over.
2. **Live GSA per diem.** Lodging and meal rates per city (NYC, Chicago, SF, LA) come from GSA's per diem API,
   fetched through Nimble. Those rates replace the hardcoded table when they're fresh.

Both are cached in MongoDB (`marketPriceCache` for 24h, `perDiemCache` for 7d). The live charge path waits at most
2.5s for a price.

**Where it's visible.**
- Backtest rows show "market +8%". Expanded, a paid-vs-market bar reads "Paid $429.26, market $494.00 · −13% ·
  within policy".
- The policy page shows per diem rates with a live dot, and a market rule on the lodging and airfare cards.
- The time machine shows the market price each decision used.
- **Powered by Nimble** badges throughout.

**Files.**
- `lib/sponsors/nimble.ts`: `marketPrice`, `parsePrices`, `refreshPerDiemRates`, `parseGsaRates`.
- `lib/policy/market.ts`: market query, route from the itinerary on the receipt, deterministic estimate, trimmed
  median.
- Engine step 8 in `lib/policy/engine.ts`.
- `app/policy/_components/FairnessLine.tsx`.

**Keys.** `NIMBLE_API_KEY`. Without it, a deterministic estimate model (city base rate × weekday × season) supplies
the price, labelled "estimate", and the badge shows "mock".

**Why it's unique.** Expense tools check against a static cap. We check against *what the same night or flight
actually costs right now*. A $312 room in a $289 market is fine, and a $574 flight on a $349 route gets a human look.

## Archil (agent D)

**What it does here.**
1. **Decision time machine.** Every policy decision is snapshotted with its full context to an Archil disk
   (`exreim/decisions/<day>/<id>.json`). That context is:
   - the charge
   - the receipt lines and the photo key
   - the calendar match and score breakdown from the scoring agent
   - the exact rules and policy version
   - running totals, trip state, per diem rates and the market price
   - the result and the engine build hash

   **Replay** loads the snapshot and re-runs it through the bundled engine *inside an Archil sandbox* (serverless
   exec with the disk mounted). It then diffs the replay against the original and also shows what today's policy
   would have done.
2. **Sandboxed backtests.** "Run in sandbox" ships the engine bundle and 60 days of charges to Archil, reruns them
   there, and checks the totals match the page to the cent.
3. **Receipt storage.** Uploaded receipt photos are stored content-addressed on the same disk.

**Where it's visible.**
- `/backtest/decisions`: the time machine. Every frozen input, plus a **Replay decision** button: "Snapshot saved →
  Replayed in an Archil sandbox → Identical decision: Paid $42.00 of $54.00".
- Every backtest row has "Snapshot + replay decision".
- The backtest page has a sandbox verify card.
- **Powered by Archil** badges.

**Files.**
- `lib/sponsors/archil.ts`: object PUT/GET, exec, `storeSnapshot`, `replayInSandbox`, `runBacktestInSandbox`,
  `storeReceipt`.
- `lib/policy/timemachine.ts`.
- `lib/policy/sandbox/runner.ts`, bundled to `runner.generated.ts`.
- `app/backtest/decisions/*`.

**Keys.** `ARCHIL_API_KEY`, `ARCHIL_DISK_ID`, `ARCHIL_REGION` (optional `ARCHIL_BASE_URL`, `ARCHIL_S3_BASE_URL`,
`ARCHIL_EXEC_IMAGE`). Without them:
- snapshots are kept in memory and in the MongoDB index
- replays and backtests run in-process with the same engine bundle
- badges show "mock"

**Why it's unique.** It isn't file storage bolted on. It makes the agent *auditable*: any payout can be pulled up
months later and replayed bit-for-bit in an isolated sandbox, so "why did it pay Maya $42?" has a provable answer.
