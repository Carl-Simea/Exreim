# Exreim: instant reimbursement

**An AI agent that spots work charges on your personal card and pays you back in seconds. No receipts, no expense reports.**

## The problem

Every company runs expenses the same way: you pay with your own card, save the receipt, fill out a report at the end of the
month, wait for a manager, wait for finance, and get your money back weeks later. Employees float the company money.
Finance teams spend hours chasing receipts for $14 toilet paper runs. And half the "work" charges that never get filed are just lost.

## How it works

1. **A charge lands.** Card feed (or our demo `/checkout`) posts the charge.
2. **The agent scores it.** Nine signals: calendar (client dinner at that place and time?), trips, merchant type, location,
   time of day, role, ship-to address, repeat purchases, and past answers. Every decision comes with a plain-English reason.
3. **Three tiers.**
   - **Work** → policy check → paid back instantly.
   - **Unsure** → one text: "Was the $33.66 at CVS for work? Reply Y or N." Reply Y, get paid.
   - **Personal** → ignored. Nobody gets asked.
4. **Policy is code, not vibes.** The company writes its policy in English; Gemini compiles it into rule cards.
   Caps, exclusions (alcohol, gifts), the $100 manager limit and the $400 daily cap run in plain code. The LLM never decides money.
5. **Paid.** Stripe test payout (or USDC on Base Sepolia via Coinbase CDP). Every payout is a ledger row before money moves.
   Billable charges become a client rebill invoice through Monk.

Scoring eval: **97.7% work precision** on held-out labeled charges, 11% sent to "unsure". Median system time from charge to
"paid back": **80ms in demo mode**, under 5s with real Stripe + Twilio.

## Architecture

```mermaid
flowchart LR
  subgraph In["Charges in"]
    CO["/checkout (QR demo)"]
    CF["Card feed / simulate day"]
  end

  CO --> API["/api/charge"]
  CF --> API

  API --> SC["Scoring agent<br/>9 signals + reasons"]
  SC <--> MDB[("MongoDB Atlas<br/>transactions, decisions,<br/>ledger, vector index")]
  SC <--> YOU["You.com<br/>merchant lookup"]
  SC <--> COG["Cognee<br/>client graph"]

  SC -->|work| POL["Policy engine<br/>(Gemini-compiled rules,<br/>plain-code limits)"]
  SC -->|unsure| SMS["Twilio<br/>'Reply Y or N'"]
  SC -->|personal| X["Ignored"]
  SMS -->|Y| POL

  POL -->|receipt needed| RV["Gemini vision<br/>receipt line items"]
  RV --> POL
  POL -->|over $100| MGR["Manager Y/N"]
  POL --> PAY["Payout<br/>Stripe / USDC (Coinbase CDP)"]
  MGR --> PAY
  PAY --> MONK["Monk<br/>AP export + client rebill"]
  PAY --> MDB

  POL -. fairness .-> NIM["Nimble<br/>hotel + flight market price"]
  POL -. snapshots .-> ARC["Archil<br/>decision time machine"]

  MDB -->|change streams| DASH["Live dashboard + /demo"]
```

## Pages

| route | what it is |
|---|---|
| `/demo` | One-screen live demo: Start demo (reset + seed), QR to `/checkout`, three tiers, paid-back counter |
| `/` | Dashboard: live feed, approvals, employee view, money flow, latency |
| `/checkout` | Phone checkout the QR opens. Buy, then get the text |
| `/policy` | Write policy in English, see compiled rule cards |
| `/backtest` | Replay 60 days of charges against any policy |
| `/rebills` | Money out vs money billed back to clients (Monk) |

## Sponsors

| sponsor | what it does here | code |
|---|---|---|
| **MongoDB Atlas** | All state, change streams for the live dashboard, vector search to match messy card descriptors to merchants, time-series charge events | `lib/db.ts`, `lib/sponsors/mongodb*.ts` |
| **Google Gemini** | Compiles English policy into rules, reads receipt photos into line items with bounding boxes, writes decision explanations | `lib/policy/gemini.ts`, `lib/policy/receipt.ts`, `lib/sponsors/gemini.ts` |
| **Twilio** | The "Reply Y or N" text, receipt photo asks (MMS), manager approvals, paid-back confirmations | `lib/notify/` |
| **Stripe** | Test-mode payouts with idempotency keys | `lib/payout/stripe.ts` |
| **Coinbase CDP** | Optional USDC payouts on Base Sepolia | `lib/payout/usdc.ts` |
| **You.com** | Looks up unknown merchants so the agent knows what a store sells | `lib/sponsors/youcom.ts` |
| **Cognee** | Employee ↔ client ↔ merchant graph, auto-tags billable client spend | `lib/sponsors/cognee.ts` |
| **Nimble** | Live hotel and flight prices + per diem, so "is this fair?" uses the real market | `lib/sponsors/nimble.ts` |
| **Archil** | Snapshots every decision so it can be replayed exactly; sandboxed backtests | `lib/sponsors/archil.ts` |
| **Monk** | Exports each payout as a finance-ops payable, invoices clients for billable spend | `lib/sponsors/monk.ts` |

Every adapter falls back to a realistic mock when its key is missing, so the app always runs. More in [docs/sponsors.md](docs/sponsors.md).

## Setup

```bash
git clone <repo> && cd Exreim
npm install
cp .env.example .env.local     # set MONGODB_URI at minimum
npm run seed                   # demo company, 3 employees, calendar, 60 days of charges
npm run dev                    # http://localhost:3000/demo
```

For the live demo on stage, set `DEMO_MODE=true` (instant mocked Twilio/Stripe/CDP/Monk, real Mongo) and set
`NEXT_PUBLIC_APP_URL` to the public URL so the QR on `/demo` opens on a judge's phone.

Other scripts:

```bash
npm test          # unit tests (scoring, policy, payout)
npm run e2e       # seed -> charge -> score -> text -> Y -> payout -> dashboard
npm run dataset   # 90-day, 25-person labeled dataset for the scoring eval
npm run build
```

## Environment variables

| variable | needed for | notes |
|---|---|---|
| `MONGODB_URI` | everything | Atlas for change streams + vector search; local mongod works with polling |
| `NEXT_PUBLIC_APP_URL` | QR code, links in texts | public URL in prod |
| `COMPANY_ID` | seed | default `co_acme` |
| `DEMO_MODE` | stage demo | `true` = instant mocks for outbound calls, Mongo stays real |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | policy compiler, receipt vision, explanations | local compiler fallback |
| `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_NUMBER` | texts | inbound webhook: `POST /api/sms` |
| `MANAGER_PHONE` | manager approvals | |
| `TWILIO_SKIP_SIGNATURE` | local curl testing only | never in prod |
| `STRIPE_SECRET_KEY`, `STRIPE_PAYOUT_DESTINATION` | payouts | `sk_test_` keys only |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`, `CDP_ACCOUNT_NAME`, `PAYOUT_RAIL`, `USDC_RECIPIENT` | USDC payouts | off unless set and the employee opts in |
| `APPROVE_API_TOKEN` | `/api/approve` | |
| `YOU_API_KEY`, `YOU_API_URL` | merchant lookup | |
| `COGNEE_API_KEY`, `COGNEE_API_URL` | client graph | |
| `MERCHANT_COLLECTION`, `MERCHANT_VECTOR_INDEX` | Atlas vector search | |
| `NIMBLE_API_KEY`, `NIMBLE_BASE_URL`, `GSA_API_KEY` | market prices, per diem | |
| `ARCHIL_API_KEY`, `ARCHIL_DISK_ID`, `ARCHIL_REGION`, `ARCHIL_BASE_URL`, `ARCHIL_EXEC_IMAGE` | decision snapshots, sandbox | |
| `MONK_EXPORT_URL`, `MONK_API_KEY`, `MONK_AR_INVOICE_URL` | AP export, client rebills | |

## Docs

- [docs/devpost.md](docs/devpost.md): hackathon submission
- [docs/pitch.md](docs/pitch.md): 60s pitch, 30s demo script, judge Q&A
- [docs/sponsors.md](docs/sponsors.md): per-sponsor details
- `docs/agent-*.md`: build logs per workstream

## License

MIT
