# Instant Reimbursement Agent

Spots your work charges the moment they hit the card and pays you back in seconds. No receipts
to chase, no expense reports. When it isn't sure, it texts you one question ("Work expense? Y/N").

## Quick start (local)

Needs Node 22 and a MongoDB **replica set** (Atlas, or local, see below). A replica set is what
makes the live dashboard work through change streams. A standalone mongod still works but falls back to polling.

```bash
cp .env.example .env.local      # set MONGODB_URI at minimum; everything else is optional
npm install
npm run seed                    # wipe + seed the demo db (npm run seed -- --dry to preview)
npm run dev                     # http://localhost:3000
```

Local MongoDB replica set in one line:

```bash
docker run -d --name mongo -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec mongo mongosh --quiet --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
# MONGODB_URI=mongodb://localhost:27017/reimburse?replicaSet=rs0&directConnection=true
```

Then on the dashboard hit **Simulate day**: 20 realistic charges stream through `/api/charge`
over 30 seconds. **Demo reset** wipes and reseeds in one click.

## Scripts

| command | what it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run seed` | wipe + seed the demo db: 3 employees, 60 days of scored history, time-series backfill |
| `npm run dataset` | write the 25-employee / 90-day / ~4.9k-charge labeled eval dataset to `reimburse_dataset` (`--dry`, `--db`, `--days`, `--seed`) |
| `npm test` | unit tests (scoring, policy, payouts, notify) |
| `npm run e2e` | end to end: seed, fire the simulated day, score, text (mocked), Y reply, receipt photo, policy, payout, dashboard, manager approval. Set `E2E_BASE_URL` to run it against a deployed URL |
| `npx tsx scripts/eval/mongo.ts` | agent B's scorer accuracy over the dataset (`MONGODB_URI=.../reimburse_dataset`) |

## Environment variables

Every sponsor integration runs on a realistic mock when its key is missing, so the app works with
just `MONGODB_URI`. The dashboard badge says "mock" when an adapter is mocked.

| variable | needed for | notes |
| --- | --- | --- |
| `MONGODB_URI` | **required** | Atlas `mongodb+srv://...`; db name from the path, default `reimburse` |
| `NEXT_PUBLIC_APP_URL` | deploys | public base URL, used for Twilio webhooks + links. Falls back to `VERCEL_URL` |
| `COMPANY_ID` | optional | default `co_acme` |
| `DEMO_MODE` | demos | `1`: Twilio / Stripe / CDP / Monk / Gemini-explainer calls return instant mocks; Mongo stays real |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini | policy compiler, receipt vision, explanations |
| `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_NUMBER` | real texts | point the number's webhook at `$NEXT_PUBLIC_APP_URL/api/sms` |
| `MANAGER_PHONE` | approvals by text | |
| `TWILIO_SKIP_SIGNATURE` | local curl only | never set in production |
| `STRIPE_SECRET_KEY`, `STRIPE_PAYOUT_DESTINATION` | Stripe payouts | `sk_test_` keys only |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`, `CDP_ACCOUNT_NAME`, `PAYOUT_RAIL`, `USDC_RECIPIENT` | USDC rail | Base Sepolia via Coinbase CDP |
| `APPROVE_API_TOKEN` | approvals API | bearer token for programmatic approve/reject |
| `YOU_API_KEY`, `YOU_API_URL` | You.com | merchant lookup |
| `COGNEE_API_KEY`, `COGNEE_API_URL` | Cognee | client graph memory |
| `MERCHANT_COLLECTION`, `MERCHANT_VECTOR_INDEX` | Atlas Vector Search | defaults `merchants`, `merchant_name_vector` |
| `NIMBLE_API_KEY`, `NIMBLE_BASE_URL`, `GSA_API_KEY` | Nimble / per diem | live market + GSA rates |
| `ARCHIL_*` | Archil | sandboxed policy runner |
| `MONK_EXPORT_URL`, `MONK_API_KEY`, `MONK_AR_INVOICE_URL` | Monk | finance export + client rebills |
| `OASIS_ROFL_URL`, `OASIS_ROFL_APP_ID`, `OASIS_PRIVATE_KEY`, `OASIS_SEAL_SECRET` | Oasis | confidential scoring of personal charges |

## Deploy (Vercel)

The repo is connected to Vercel: `main` is production, every branch gets a preview URL.

1. Atlas: create a cluster (any tier is a replica set), allow `0.0.0.0/0` in Network Access (Vercel IPs are dynamic), copy the SRV string.
2. Vercel project settings, Environment Variables: set `MONGODB_URI` and `NEXT_PUBLIC_APP_URL` (your production URL) plus any sponsor keys. `DEMO_MODE=1` for stage demos.
3. Push. Build is plain `next build`; `vercel.json` pins `iad1` (next to Atlas us-east-1) and gives API routes 30s (`/api/stream` sets its own 60s).
4. Seed once: `MONGODB_URI=<atlas> npm run seed` from your machine, or hit **Demo reset** on the deployed dashboard.
5. Twilio: set the number's incoming-message webhook to `https://<prod>/api/sms`.

Serverless notes: the Mongo client is cached on `globalThis` (one pool per warm function). The live
stream is SSE that closes every ~50s; the browser reconnects on its own and falls back to polling if
the stream keeps failing.

## Coder: one-click dev environment

`coder/main.tf` is a [Coder](https://coder.com) workspace template for the whole stack.

```bash
coder templates push reimburse -d coder/
coder create my-ws --template reimburse
```

Each workspace is two containers on a private Docker network:

- **workspace**: Node 22, the repo cloned at the branch you pick, `npm ci`, the demo db seeded, `next dev` on :3000 exposed as the **Dashboard** app, and VS Code in the browser (code-server module)
- **mongo**: MongoDB 7 as a single-node replica set, so change streams behave exactly like Atlas. No published ports.

Parameters: repo, branch, mode, CPU, and an optional Gemini key. The key is an ephemeral parameter: it
lives in the workspace env, never in the repo or a `.env` file on a laptop.

### Running the scoring agent in a governed workspace

Pick **mode = Governed scoring agent**. The same template then:

1. writes the 4.9k-charge labeled dataset (`npm run dataset`) into the workspace's own Mongo
2. runs agent B's scorer over every charge in time order (`scripts/eval/mongo.ts`), with only what was known at that moment
3. reports work precision, unsure rate and p50 latency as live **workspace metadata** in the Coder UI

Why that matters for an agent that moves money:

- **Isolation**: the scorer sees one workspace-local database with synthetic data, and no production credentials exist inside it. Nothing exposes a port; the only way in is the Coder agent (SSH, apps, port-forward), which is authenticated and audited.
- **Accountability**: Coder's audit log records who created, started, rebuilt or changed parameters on the workspace, so any eval result can be traced to an exact branch and template version.
- **Limits**: CPU and memory are capped by the template; admins can add autostop/TTL and quotas so a runaway job can't burn the cluster.
- **Same code path**: the scorer that runs here is the one `/api/charge` uses. Workspace runs aren't a separate mock, so a regression in a branch shows up as a metadata number before it merges.

## How the pieces fit

- `app/api/charge`: score, then reimburse (`lib/payout`), or text a Y/N question (`lib/notify`), or ignore. Every decision is stored with its reason and signals.
- `lib/scoring` (agent B): deterministic signals (calendar, trip, office/hours, merchant type, past answers, receipts), <5ms per charge without an LLM. The LLM only writes explanations; it never decides money.
- `lib/policy` (agent D): pure policy engine (caps, per diem, exclusions, receipts) plus Gemini policy compiler.
- `lib/payout` (agent C): ledger-first payouts (Stripe / USDC / mock), manager approvals, receipts by MMS, Monk export and client rebills.
- `lib/sponsors/*`: one adapter per sponsor, each with a mock fallback. See `docs/sponsors.md`.
- Dashboard (agent A): server-rendered, live through MongoDB change streams over SSE (`/api/stream`), time-series activity chart over `charge_events`.

## Contracts between agents

- `lib/types.ts`: shared types. `Transaction` is fixed.
- `lib/db.ts`: `collections()` returns typed `employees, transactions, policy, decisions, feedback, companies, calendar, receipts, messages, payouts`.
- **Decisions** (one per transaction, unique on `transactionId`) drive the dashboard:
  `{ transactionId, employeeId, tier: "work"|"unsure"|"personal", score?, reason, signals: string[], createdAt, paidAt?, amountPaid? }`
