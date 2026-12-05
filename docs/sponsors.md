# Sponsors

One section per sponsor: what it does in the app, where the code lives, and why it's not a token integration.
Each adapter lives in `lib/sponsors/<name>.ts` and falls back to a realistic mock when keys are missing.

<!-- agent A: other sponsors' sections go here; keep Monk's section as is (agent C) -->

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
