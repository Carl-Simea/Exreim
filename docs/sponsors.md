# Sponsors

One section per sponsor: what it does in the app, where the code lives, and why it's not a token integration.
Each adapter lives in `lib/sponsors/<name>.ts` and falls back to a realistic mock when keys are missing.

<!-- agent A: other sponsors' sections go here; keep Monk's section as is (agent C) -->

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
