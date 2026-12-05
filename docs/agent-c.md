# agent C: notify + payout

Owns `lib/notify/`, `lib/payout/`, `lib/sponsors/monk.ts`, `app/api/{sms,charge,approve,rebill}/`,
`app/components/MoneyFlowPanel.tsx`, `app/rebills/`.

Tests: `npx tsx --test lib/payout/__tests__/*.test.ts` (52 tests, Twilio/Stripe/CDP/Monk/Gemini/Mongo all faked).

## Status

- [x] MMS receipts: over $75 or a mixed purchase (restaurant, bar, grocery, pharmacy, big-box...) texts
      "Snap a photo of the receipt". The photo goes to agent D's `parseReceipt`, then `checkPolicy` with the
      line items, and only the approved amount is paid. Unreadable or mismatched receipts get a retry text.
- [x] Manager approvals: anything at or over $100 (or past the $400/24h cap) texts the manager
      "Maya requests $250.00 hotel, approve? Y/N". The manager replies Y/N by SMS, or uses the dashboard via `/api/approve`.
- [x] Ledger: every payout is a row in `payouts` **before** money moves (amount, reason, policy result,
      Stripe id or tx hash, timestamps, `history` timeline). $0 policy rejections are logged too.
- [x] Safety: idempotency key per transaction (unique index) + Stripe idempotency key per ledger row, so a
      double Y never pays twice. Atomic status claims. Daily cap summed from the ledger. Twilio signature check.
      Per-phone rate limit (10 texts/min, 30 charges/min). Media URLs must be Twilio's (no SSRF).
- [x] Clear texts for every outcome (see `lib/notify/messages.ts`): paid in full, partial
      ("Paid back $42.00 of $54.00, 2 beers excluded."), needs manager, declined, not covered, marked personal, receipt asks.
- [x] USDC on Base Sepolia via the Coinbase CDP SDK (`lib/payout/usdc.ts`). Off unless CDP keys are set
      **and** the employee opts in. Stripe stays the default.
- [x] Monk sponsor adapter (`lib/sponsors/monk.ts`): each paid reimbursement is exported as a payable finance-ops record.
- [x] Tests for every flow.
- [x] Standards pass: zod on every API input (charge, approve, Twilio webhook), no `any`, money always `$1,234.56`,
      retries (Stripe network retries, Twilio resend, Monk backoff), mocks when keys are missing.
- [x] Merged build check: A + B + D + C passes `next build` (after the two fixes under "Blocking the build").

## Phase 3: Monk client rebills

- [x] Billable charges (Cognee tag on `decisions.billable`, manual tag, or calendar "Dinner w/ <Client>") get a
      Monk AR rebill invoice as soon as they're paid: "paid Maya $86 → invoice Northwind $86". One invoice per payout.
- [x] Money out vs money back in panel (`MoneyFlowPanel`, on `/rebills`) with the Powered by Monk badge, live counters,
      slide-in rows, relative times, mobile layout. Screenshots in `docs/screenshots/`.
- [x] `GET /api/rebill` (summary), `POST /api/rebill {transactionId, clientName, projectName?}` (manual tag).
- [x] Merged `agent-a` into `agent-c`. A's `lib/notify/reply.ts` (`handleReply`) and `lib/payout/approve.ts`
      (`approvePayout` / `rejectPayout`) keep their signatures but run on the ledger-first engine.
      Texts are still logged to `messages`. The branch builds on its own now.

**For B (Cognee):** write `decisions.billable = { clientId, clientName, projectId?, projectName?, source: "cognee",
confidence (0..1), evidence }`. Invalid tags are ignored. Under 0.6 confidence nothing is invoiced.

**For A:** drop `<MoneyFlowPanel initial={await moneyFlow()} />` into the dashboard
(`import MoneyFlowPanel from "@/app/components/MoneyFlowPanel"`, `moneyFlow` from `@/lib/payout/rebill`). It polls
`/api/rebill` every 3s. Swap that for your change stream when it's ready. Also add `MONK_AR_INVOICE_URL` to
`.env.example`.

## Who decides money

Never the LLM. Gemini only reads the receipt into line items (zod-validated by agent D). Exclusions, caps,
the approved amount, the $100 auto-pay limit and the $400 daily cap are all plain code in `lib/policy/check.ts`
and `lib/payout/index.ts`. The limits are constants, not env vars.

## Flows

```
charge ──score──> work ──receipt needed?──yes──> "snap a photo" ──MMS──> parseReceipt ─┐
   │               │                                                                  │
   │               └──no─────────────────────────────────────────────────────────────┴─> checkPolicy ─> ledger row
   ├─> unsure ──> "Work expense? Reply Y or N" ──Y──> (same as work)   ──N──> personal + text
   └─> personal ──> ignored                                                            │
                                                     < $100 and under cap ──> pay ─> text ─> Monk
                                                     otherwise ──> manager Y/N (SMS or /api/approve) ─> pay
```

## API

`POST /api/charge` `{phone, merchant, category, amount, lat?, lng?, timestamp?}` scores the charge and acts on it.
Returns `{transaction, score, action, outcome?, payout?}`.

`POST /api/sms` is the Twilio inbound webhook. Point the Twilio number's "A message comes in" here.

`GET /api/approve` returns `{pending: [{payoutId, status, amount, reason, policy, history, employee, transaction}]}`.

`POST /api/approve` `{payoutId, decision: "approve" | "reject", by?}` returns 200, 400, 404 or 409 (already decided).
If `APPROVE_API_TOKEN` is set, send `Authorization: Bearer <token>`.

## Collections agent C writes

| collection | what |
|---|---|
| `payouts` | the ledger, one row per transaction (`idempotencyKey: "tx:<id>"`), with `history[]` (status, note, at, by) and `monk` export status |
| `receipt_requests` | receipts we're waiting on |
| `monk_exports` | Monk AP records (mock mode), shaped exactly like the live payload |
| `monk_invoices` | Monk AR rebill invoices (mock mode) |
| `rebills` | our record of every rebill (live or mock): payout → client invoice, unique per payout |
| `rate_limits` | per-phone hits, TTL 1h |

Also updates `transactions.status`, `decisions.paidAt/amountPaid` (dashboard counter) and `feedback`.

## Env

| var | needed for | without it |
|---|---|---|
| `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_NUMBER` | real texts + signature check | texts logged to console, no signature check |
| `NEXT_PUBLIC_APP_URL` | Twilio signature URL on Vercel | falls back to forwarded host headers |
| `MANAGER_PHONE` | approval texts (or `employee.managerPhone`) | approvals only on the dashboard |
| `STRIPE_SECRET_KEY` (`sk_test_` only) | test-mode payouts | mock payouts (still in the ledger) |
| `STRIPE_PAYOUT_DESTINATION` | Connect transfer to `acct_...` | PaymentIntent on a test card, Stripe receipt link |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET` | USDC rail | Stripe |
| `PAYOUT_RAIL=usdc`, `USDC_RECIPIENT` | USDC for everyone (else per employee `payoutRail: "usdc"` + `walletAddress`) | Stripe |
| `MONK_EXPORT_URL`, `MONK_API_KEY` | live Monk AP export | records stored in `monk_exports` |
| `MONK_AR_INVOICE_URL` (+ `MONK_API_KEY`) | live Monk rebill invoices | stored in `monk_invoices` |
| `APPROVE_API_TOKEN` | lock down `/api/approve` | open (demo) |
| `TWILIO_SKIP_SIGNATURE=1` | local curl only | |

## Sponsor: Monk

I couldn't verify a public write API: monk.com docs aren't reachable from the build sandbox, and search only turned up
their read-only MCP server. So the adapter sends a documented, zod-validated `MonkRecord` (payable,
counterparty, amount, requested amount, lines with reimbursable flags, payment rail and reference, approver) to a
configurable endpoint. It uses bearer auth, an `Idempotency-Key` header and backoff retries. With no keys it stores the
same record in Mongo. Export runs after the employee is paid and can never block or undo a payout.
UI badge metadata: `MONK_SPONSOR` in `lib/sponsors/monk.ts` ("Powered by Monk").

## Asks for other agents

- **A**: add `@coinbase/cdp-sdk` to package.json (USDC rail is loaded dynamically, so the build is fine without it,
  but the rail can't run). Add the env vars above to `.env.example`. Show the `/api/approve` queue with
  approve/decline buttons, `history[]` as a timeline, and a "Powered by Monk" badge on paid rows. Add framer-motion if you want it.
  Note: `/` builds as static (○). If it reads Mongo, add `export const dynamic = "force-dynamic"` or it'll show build-time data.
- **B**: `lib/scoring/__tests__/scoring.test.ts:42` uses `status: "pending"`, which isn't a `TransactionStatus`.
  This fails type checking and breaks `next build` for the whole app.
- **D**: `app/policy/PolicyEditor.tsx:68` has an unescaped `'` (`react/no-unescaped-entities`). This also breaks `next build`.

## Notes / tradeoffs

- The daily cap is a rolling 24h window, not a calendar day.
- Manager-approved payouts skip the auto-pay limit and the cap (the manager is the override), but they still count
  toward the cap for later auto-pays.
- A manager reply applies to the most recent request sent to that phone. If the manager is also an employee,
  their pending approval wins over their own unsure charge.
- A USDC transfer has no rail-side idempotency key, so the ledger's atomic `paying` claim is the guard. A crash
  mid-transfer leaves the row in `paying` for a human to check, never auto-retried.
