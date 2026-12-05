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
