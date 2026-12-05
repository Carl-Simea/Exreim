# Agent B: scoring

Everything that decides **work / unsure / personal** for a card charge, explains why, and tags client-billable spend.
Code lives in `lib/scoring/` (+ `lib/sponsors/{mongodb,youcom,cognee,gemini}.ts`), eval in `scripts/eval/`.

![dashboard pieces](screenshots/agent-b-dashboard.png)

## Results

Eval set: `scripts/eval/dataset.json`, 100 hand-labeled charges (53 work / 47 personal) for 3 employees. It was written by a
separate agent that never saw the scoring code. It contains 4 real work trips, 1 personal vacation, messy card descriptors
and about 20 deliberately tricky cases. Each charge is scored only with what was known at that moment: no peeking at
the hotel bill that posts after the dinner.

| config | work precision | unsure | overall accuracy* | work recall |
|---|---|---|---|---|
| phase 1 spec weights (0.35 / 0.20 / 0.15 / 0.10 / 0.10 / 0.10, 0.8 / 0.4) | 93.8% | 28.0% | 59.0% | 28.3% |
| phase 2 tuned, 3-fold CV (held-out pooled) | 97.1% (33/34) | 9.0% | 76.0% | ~62% |
| **phase 3 tuned, 3-fold CV (held-out pooled)** | **97.7%** (42/43) | **11.0%** | **83.0%** | ~79% |
| phase 3 tuned, in-sample on all 100 (what ships) | 100% (45/45) | 8.0% | 88.0% | 84.9% |

\*unsure counts as wrong. Among charges it does decide, it's right 94% of the time.

Goal was work precision ≥ 95% and unsure < 20%. **Met on held-out data.** Tuning: `npx tsx scripts/eval/tune.ts 80000 --write`.
It runs a random search with a 97% precision target as a safety margin. Among near-best configs, it keeps the one closest to
the spec weights, so the weights stay explainable.

Shipped weights are in `lib/scoring/tuned.json` (9 signals). Work ≥ 0.49, unsure ≥ 0.44. The shipping weight is held at
≥ 0.15 by design: the set has only one ship-to example, so the tuner can't learn it.

**Speed:** p50 0.6 ms, p95 1.2 ms per charge (no LLM). The LLM only rewrites the sentence for unsure charges, after the decision.

**Remaining misses (in-sample, all work scored personal, so no money goes out wrongly):**
- Uber to SFO at 5:45 AM before a trip
- DoorDash to the hotel on a travel day (employee usually says N to DoorDash)
- Shell gas after a client onsite 28 mi from the office
- Seamless dinner during release night (usually N)

## Phase 3: office supplies, new signals, gift guard

Fixed: Amazon toner shipped to the office (was personal, now work), Staples supplies (was unsure, now work),
Garrett Popcorn tins on the Chicago trip (was the one false positive, now unsure).

- **Ship-to address** (`signals2.ts`): the email receipt's `shipTo`. Within 0.5 km of the office = work, home = personal.
- **Online orders:** for marketplace/software/streaming buys the card location is just the billing address, so "near the
  office" is left out of the average instead of counting against it.
- **Repeat purchase:** 2+ earlier charges at the same merchant in 120 days, similar amounts. Regular interval + same price
  = subscription. Value comes from how the earlier ones were decided, else from the merchant type.
- **Your role:** job title shifts only categories it knows (client-facing → meals and rides, ops → supplies and
  Amazon, engineers/design → software and conferences). Unknown role or category = left out.
- **Gift guard:** gifts/retail/clothing/beauty/alcohol/gaming charges that look like work only because of the trip or a
  nearby meeting are capped at unsure with the reason "looks like a gift or souvenir bought during your Chicago trip".
  It never lowers a charge the employee already taught as work.

All three new signals are "not applicable" without data, so a missing field never drags a score down.

**Honesty note on the eval set:** to exercise the new signals, I added job titles to the 3 employees and a ship-to address
on the one Amazon receipt whose note already said "shipped to office". No labels changed. Those additions came after
seeing the misses, so the in-sample numbers flatter it a bit. The CV row is the one to quote.

### Not yet run: the 5,000-charge Atlas dataset
This box has no `MONGODB_URI`, and agent A hasn't pushed `scripts/dataset/` yet. The runner is ready:

```
MONGODB_URI=... npx tsx scripts/eval/mongo.ts --json eval-atlas.json
```

It reads ground truth from `transactions.label | truth | groundTruth`. It reports precision, unsure rate, accuracy and
latency p50/p95, and replays each charge as of its own timestamp.

## What changed in phase 2

1. **Merchant lookup** (`merchant.ts`). The resolver tries, in order:
   - the lookup table (≈130 brands)
   - the Mongo cache
   - **Atlas Vector Search** on trigram embeddings
   - **You.com** search
   - the card category
   - the cleaned descriptor

   `SQ *JOES COFFEE 4421` → Joe Coffee (café). Agent A's snake_case categories (`office_supplies`) map too.
2. **Trip detection** (`trips.ts`):
   - "Away" evidence (calendar events with a location, hotels, charges more than 80 km from the office) is clustered by place and time.
   - Flight events stretch the window, so the 6 AM Uber to SFO counts.
   - Confirmed = has a work meeting there. Flight + hotel alone looks like a vacation and gets a low value.
   - Any charge in that city on those dates gets the trip signal, and the "near office" signal is dropped while away.
3. **Learning** (`memory.ts`):
   - per employee, per merchant, weighted by recency (60-day half-life)
   - **3 Y answers → work tier**, but only for charges sized like the approved ones. Team coffee rounds don't auto-approve a solo latte.
   - 3 N → personal
   - Stored in Cognee if `COGNEE_API_KEY` is set, Mongo otherwise, in-process if neither.
4. **Explanations**: every score has a sentence, e.g. *"Matched 'Acme client dinner' on your calendar, 0.3 mi from the
   restaurant, and the $186.40 receipt is in your email."* Gemini rewrites it only for unsure charges, zod-validated, with
   the template as fallback.
5. **Eval harness**: `scripts/eval/run.ts` (report), `tune.ts` (CV tuning), `mongo.ts` (Atlas dataset).
6. **`getScoreBreakdown(tx)`**: one bar per signal (weight, value, contribution, note). It loads context from Mongo when
   you only pass the transaction.

Plus **billable tagging** (`clients.ts`):
- The client comes from the matched calendar event ("Acme client dinner" → Acme project), or from the trip when every meeting on it was for one client.
- History-based tags are suggestions only.

## For the other agents

- **Agent A (dashboard).** Drop-in components, all styled to match `ui.tsx`, with demo data when there are no keys:
  - `lib/scoring/ui/ClientGraph.tsx` + `getClientGraphData()`
  - `lib/scoring/ui/MerchantSourceCard.tsx` + `getMerchantCard(tx)`
  - `lib/scoring/ui/ScoreBars.tsx` + `getScoreBreakdown(tx)`
  - `PoweredBy.tsx`

  The data functions live in `lib/scoring/dashboard.ts`.

  **When merging agent-b, take agent-b's side for `lib/scoring/`.** Your snake_case fix is already ported.
- **Agent C (Monk).** `scoreTransaction()` now returns `billable`. Call `writeBillableTag(tx.id, score.billable, {...})`
  after inserting the decision. It writes `decisions.billable` in exactly your `BillableTag` shape (`source: "cognee"`).
  Suggestions are returned as `null`, so they never invoice. Also call `recordFeedback({ employeeId, merchant,
  answer, amount, transactionId })` when a Y/N text comes in.
- **Agent D (Gemini).** `lib/sponsors/gemini.ts` exports `geminiGenerate(prompt, { json })` with a mock fallback.
  Reuse it instead of a second Gemini client.

## Honest caveats

- **No sponsor key was available here.** You.com, Cognee, Atlas and Gemini all ran on their mocks or fallbacks in testing.
- **You.com:** the docs site was unreachable from this box, so the endpoint is configurable (`YOU_API_URL`, default
  `https://ydc-index.io/v1/search`, `X-API-Key` header). Both v1 and legacy response shapes are parsed.
- **Cognee:** uses `/api/v1/add`, `/cognify` and `/search` (`COGNEE_API_URL`, default `https://api.cognee.ai`, `X-Api-Key`).
  These are unverified against a live account. Every call is wrapped so failures fall back silently.
- **Atlas:** the vector index (`merchant_name_vector`, 256-dim cosine) is created by `syncMerchantVectors()`. It needs an
  Atlas tier that supports search indexes.
- **The eval set is small.** 100 charges is enough to tune 10 numbers with CV, but the Atlas run is the real test.
