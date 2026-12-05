# agent C: notify + payout

Owns `lib/notify/`, `lib/payout/`, `lib/sponsors/monk.ts`, `app/api/{sms,charge,approve,rebill}/`,
`app/components/MoneyFlowPanel.tsx`, `app/rebills/`.

Tests: `npx tsx --test lib/payout/__tests__/*.test.ts` (58 tests, Twilio/Stripe/CDP/Monk/Gemini/Mongo all faked).
Full-stack e2e (real browser + real Mongo + running server): `lib/payout/__e2e__/checkout-flow.ts`, see Phase 4.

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

## Phase 4: demo-safe, e2e, latency

- [x] Phase 2 list re-checked: MMS receipts, manager approvals, ledger, idempotency + cap (reserve-then-check, so racing
      charges can't both slip under) + Twilio signature + rate limits, outcome texts, USDC, tests. All done and covered.
- [x] `DEMO_MODE=true`: Twilio, Stripe, Coinbase CDP, Monk (AP + AR), the Gemini explainer on the charge path, **and
      receipt photos** (no media download, no vision call; a receipt itemized to match the charge stands in) all return
      instantly with real-looking ids (`SM…`, `pi_3…`, `0x…`, `RB-…`). This holds even when real keys are set. Mongo stays real, so
      the ledger, history, texts in `messages` and timings are genuine. (`lib/payout/demo.ts`)
- [x] Checkout cart = receipt: `/api/charge` takes optional `items[]`. When it's there, no photo is asked and policy runs on the cart.
      Response includes `orderId`.
- [x] Latency: every stage is marked in `timings` (charge_received, scored, work_check_sent, reply_received,
      receipt_requested/received, policy_checked, manager_requested/decided, payout_sent, paid_text_sent).
      System time excludes waiting on people. `GET /api/latency` returns p50/p95/% under 5s plus per-run stages.
      `LatencyPanel` renders it (on `/rebills` now).
- [x] e2e against `agent-a` (agent-a @ e62a699 merged with agent-c, seeded with `npm run seed`, `DEMO_MODE=true`):
      **34/35 steps pass**. Run:
      `BASE_URL=http://localhost:3000 MONGODB_URI=... npx tsx lib/payout/__e2e__/checkout-flow.ts`

### e2e results (Sat 2026-12-05)

| flow | path | system time buy → "Paid back" | waiting on people | outcome |
|---|---|---|---|---|
| /checkout CVS cart (real browser, 390px) | scored **personal** | – | – | no text (see break 1) |
| Uber on a work trip | work → weekend flag → manager Y | **97ms** | 33ms | paid, ledger 7 events, Monk AP, rebill Northwind $23.40 |
| client dinner, Keens $64.20 | work → receipt photo → manager Y | **81ms** | 44ms | paid, ledger 7 events, Monk AP, rebill Northwind $64.20 |

Median 0.08s, p95 0.10s, 100% under 5s (screenshot: `docs/screenshots/e2e-rebills-latency.png`). That's with
`DEMO_MODE`. With real keys the auto path adds roughly one Stripe confirm (~1-2s) and two Twilio sends (~0.3s each),
which is still under 5s. The work-check reply wait is counted as people time, not system time.

### Breaks found

Fixed on my side:
- Demo could stall on a receipt photo (media download + Gemini vision on venue wifi). Now mocked in `DEMO_MODE`.
- Checkout carts were asked for a photo (CVS counts as a mixed purchase). The cart now counts as the receipt.

On other agents' sides:
1. **A/B, scoring: the headline /checkout buy never reaches a text.** The CVS cart scores `personal` for all 3 seeded
   employees (0 to 0.21). This holds even with a work trip on the calendar at that spot ("pharmacy is usually personal",
   prior personal marks, weekend). The demo's buy click ends silently. Fix options:
   (a) the seed puts the demo buyer on a trip today and drops their personal CVS history, or
   (b) /checkout sells something that scores unsure/work (office supplies), or
   (c) a pharmacy charge inside a travel event lands in `unsure` instead of `personal`.
2. **A, checkout: `/checkout` sends no `lat`/`lng`/`timestamp`**, so the charge lands at the employee's office "now". With
   any trip, the location signal can't match. Send the trip location (or let `/checkout?as=maya` pick a scenario).
3. **A, checkout: an unknown phone gets a 404** (`no employee with phone …`). A judge typing their own number sees a
   failure. Either show a friendly "use a demo number" hint, or add a demo phone picker.
4. **A, dashboard: `LatencyPanel` isn't on `/`** (MoneyFlowPanel is).
   `import LatencyPanel from "@/app/components/LatencyPanel"` + `latencyReport` from `@/lib/payout/timing`.
5. **A, .env.example: add `DEMO_MODE=`.**
6. Weekend flag (D's default `weekend: "flag"`) sends every Saturday-demo charge to the manager, even $23. That works, but
   the demo will always show the manager step on a weekend. Set `weekend: "allow"` for the demo if you want the auto-pay path.
7. In `DEMO_MODE` the "Paid back" link points at a mocked Stripe test-dashboard id, which 404s if tapped. Harmless, but
   don't tap it on stage.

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

`POST /api/charge` `{phone, merchant, category, amount, lat?, lng?, timestamp?, items?: [{name, quantity, price}]}` scores the
charge and acts on it. `items` (a checkout cart) counts as the receipt. Returns `{orderId, transaction, score, action, outcome?, payout?}`.

`GET /api/latency?limit=30` returns `{budgetMs: 5000, count, p50Ms, p95Ms, withinBudgetRate, recent: [{transactionId, path, systemMs, humanMs, stages}]}`.

`GET /api/rebill` returns money out vs back in. `POST /api/rebill` manually tags a charge to a client.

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
| `timings` | per-transaction stage timestamps (`marks.<stage>`), read by `/api/latency` |
| `line_items` | checkout carts sent with a charge; used as the receipt |

Also writes every text to `messages` (dashboard phone view), and updates `transactions.status`, `decisions.paidAt/amountPaid` (dashboard counter) and `feedback`.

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
| `DEMO_MODE=true` | live demo: every external call mocked instantly | real calls where keys exist |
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

- **A**: Add the env vars above to `.env.example`. Show the `/api/approve` queue with
  approve/decline buttons, `history[]` as a timeline, and a "Powered by Monk" badge on paid rows.
- Earlier build blockers (B's `"pending"` test status, D's PolicyEditor apostrophe, `/` static) are fixed on agent-a.
- Phase 4 asks: see "Breaks found" above.

## Notes / tradeoffs

- The daily cap is a rolling 24h window, not a calendar day.
- Manager-approved payouts skip the auto-pay limit and the cap (the manager is the override), but they still count
  toward the cap for later auto-pays.
- A manager reply applies to the most recent request sent to that phone. If the manager is also an employee,
  their pending approval wins over their own unsure charge.
- A USDC transfer has no rail-side idempotency key, so the ledger's atomic `paying` claim is the guard. A crash
  mid-transfer leaves the row in `paying` for a human to check, never auto-retried.
