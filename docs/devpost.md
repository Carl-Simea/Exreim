# Exreim: get paid back before you leave the store

## Inspiration

Every one of us has a folder of crumpled receipts we meant to expense. Buying toilet paper for the office, an Uber to a
client, a coffee with a candidate: you pay with your own card, then spend 20 minutes a month on an expense report, then wait
two to six weeks to get your own money back. Finance teams hate it too. They chase receipts for $14 purchases and approve
reports nobody reads.

The thing is, most of the information is already there. Your calendar knows you had a client dinner at Keens at 7pm. The
card network knows you spent $64.20 at Keens at 8:41pm. Your company policy says client dinners are covered up to $75 a head,
no alcohol over two drinks. A person does that matching by hand today. We wanted an agent to do it in milliseconds and
just pay you.

## What it does

Exreim watches card charges and decides, for each one, whether it was for work.

- **Work** (high confidence): it checks the charge against company policy and pays you back right away. You get a text:
  "Paid back $33.66 for CVS Pharmacy."
- **Unsure**: it texts you once: "Was the $33.66 at CVS for work? Reply Y or N." Reply Y and the money is on its way.
- **Personal**: it stays out of it. Nobody gets asked about their weekend groceries.

Around that core:

- **Policy in plain English.** Finance writes "Client dinners up to $75 per person, no alcohol beyond two drinks, hotels at
  or under market rate." Gemini compiles it into rule cards they can read and edit. Limits are enforced by plain code, never the LLM.
- **Receipts only when they matter.** Over $75 or a mixed basket (pharmacy, grocery, bar)? It asks for a photo. Gemini
  vision reads the line items, draws boxes on the receipt (green paid, red cut) and pays only the covered part:
  "Paid back $42.00 of $54.00, 2 beers excluded."
- **Manager approvals by text** for anything over $100 or past the $400 daily cap.
- **Fairness check.** Hotels and flights are compared to the live market price (Nimble) and per diem, so "$389 a night"
  gets judged against what that city actually costs that night.
- **Client rebills.** Charges tied to a client (from the calendar or the Cognee client graph) become an invoice back to
  the client through Monk: "paid Maya $86, invoiced Northwind $86".
- **Backtest.** Replay 60 days of real charges against any policy draft and see what would have been paid, cut, or flagged
  before you publish it.
- **Time machine.** Every decision is snapshotted (Archil) and can be replayed exactly. Auditors love this.
- **Private by default.** Charges the agent calls personal are scored inside an Oasis ROFL enclave and sealed. The company
  sees amount and date, nothing about where you were or what you bought.
- **Live dashboard** on MongoDB change streams: charges land, get tagged, and get paid in front of you.

## How we built it

- **Next.js 15 + React 19 + Tailwind**, deployed on Vercel.
- **MongoDB Atlas** holds everything: transactions, decisions, the payout ledger, texts, timings. Change streams push
  updates to the dashboard over server-sent events. Atlas Vector Search matches messy card descriptors
  (`SQ *SWEETGREEN 0221`) to real merchants.
- **Scoring agent:** nine signals (calendar, trips, merchant type, location, time of day, role, ship-to address, repeat
  purchases, past answers) with weights tuned by random search on a labeled dataset. Each decision ships with per-signal
  bars and a one-sentence reason. You.com fills in unknown merchants; Cognee keeps the employee ↔ client ↔ merchant graph.
- **Policy engine:** Gemini turns English policy into a zod-validated rule set. A local compiler takes over if Gemini is
  down. Gemini vision parses receipts into line items. All money math is deterministic TypeScript.
- **Payouts:** Stripe test mode with idempotency keys, plus an optional USDC rail on Base Sepolia through the Coinbase CDP SDK.
  Every payout is written to the ledger before money moves, so a double "Y" can never pay twice.
- **Texts:** Twilio for SMS and MMS, with signature checks and per-phone rate limits.
- **Demo mode:** one flag makes every outbound call (Twilio, Stripe, CDP, Monk, receipt vision) instant with realistic ids,
  while Mongo stays real. Venue wifi can't break the demo.
- We built it as six parallel workstreams (setup + dashboard, scoring, notify + payout, policy, integration, demo + docs)
  that merged into one branch every 30 minutes.

## Challenges we ran into

- **Precision over recall.** Paying someone for a personal purchase is much worse than asking one extra question. Our first
  weights hit 93.8% work precision with 28% of charges sent to "unsure". Tuning on held-out data got us to 97.7% precision
  with only 11% unsure.
- **Trips are tricky.** A pharmacy run on a work trip, a personal vacation that looks exactly like a trip, a train ticket
  bought at your home station on the way out. We had to teach the scorer what a trip looks like from both ends.
- **Keeping the LLM away from money.** It was tempting to let Gemini decide amounts. We drew a hard line: the model reads
  and explains, code decides and pays.
- **Live without fragility.** Change streams need Atlas; serverless functions can't hold a socket forever. We built 50s SSE
  connections that reconnect themselves, with a polling fallback.
- **Merging six agents' work** into one app every half hour without breaking the build.

## Accomplishments that we're proud of

- **97.7% work precision** on held-out labeled charges, with 11% of charges asking a human.
- **About 80ms** median system time from charge to "paid back" in demo mode, and well under 5 seconds with real Stripe and Twilio.
- A full ledger with idempotency, daily caps and atomic claims: you can hammer "Y" and it pays once.
- Policy you can read: the rule cards sit next to the English they came from, with warnings where the policy is ambiguous.
- A demo a judge can do from their own phone in 30 seconds.

## What we learned

- The best expense report is the one nobody writes. Most of the "judgment" in expenses is just joining data people already have.
- A good "unsure" tier is the whole product. Asking one short question at the right moment beats both full automation and full manual.
- LLMs are great at turning messy inputs (policy prose, receipt photos, card descriptors) into structure. They should stop there.

## What's next for Exreim

- Real card feeds (Plaid, Marqeta, Ramp/Brex webhooks) instead of the demo checkout.
- Google/Outlook calendar and Gmail receipt sync per employee.
- Per-team policies and approval chains.
- Accounting sync (QuickBooks, NetSuite) next to the Monk export.
- Learning from every Y/N reply per person, so the unsure tier keeps shrinking.
- A pilot with a 20-50 person company that reimburses a lot of small purchases today.

## Built with

- Next.js
- React
- TypeScript
- Tailwind CSS
- Framer Motion
- MongoDB Atlas (change streams, vector search, time series)
- Google Gemini
- Twilio
- Stripe
- Coinbase Developer Platform (USDC on Base Sepolia)
- You.com
- Cognee
- Nimble
- Archil
- Monk
- Oasis (ROFL)
- Coder
- Zod
- Vercel
