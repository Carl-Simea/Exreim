# Integration status (agent E)

Branch `integration` → merged into `main` (Vercel deploys main).

## 2026-12-05 18:13 UTC (final demo fixes, main = 165f9d5, Vercel deploy: success)

**Works (verified locally, `next start`, DEMO_MODE=true, zero keys, 3/3 runs in a row):**
/checkout with any new phone → demo employee auto-created → charge scored **unsure** → "Work expense? Reply Y or N" →
Y → policy cuts the snacks (partial, allowed) → paid back $19.63 of $36.62 → dashboard shows paid, LatencyPanel updates.
No manager step on Saturdays any more. Build, tsc, tests 156/156, e2e 9/9 all green.

**Changed:**
- `/checkout` sends office lat/lng, current timestamp and `demo: true`
- `/api/charge`: unknown phone → employee cloned from `DEMO_EMPLOYEE_ID` (default `emp_priya`); DEMO_MODE + `demo` pins the tier to unsure
- policy: weekend rule off in DEMO_MODE
- payout: auto-pay only when `result.allowed === true` (a receipt-only flag cleared by an attached receipt counts); otherwise manager. Timestamp already flows into the policy tx
- LatencyPanel always mounted on `/`, polls every 3s; `DEMO_MODE` and `DEMO_EMPLOYEE_ID` in `.env.example`

**Not verified:** the run on the deployed Vercel URL. This container's network can't reach `*.vercel.app`
(proxy refuses it); the request to allow the host timed out unanswered.

**Vercel env must have:** `DEMO_MODE=true` and `MONGODB_URI` (without it each serverless instance has its own in-memory db).

## 2026-12-05 17:55 UTC (re-merge #2)

New: agent-a only (Oasis UI private rows + unseal, Oasis ROFL scorer service/Dockerfile, sponsors.md sections). Merged clean.
Build passes, tsc clean, tests 156/156, zero-key e2e 9/9, HTTP loop green (checkout → unsure → Y → snacks cut →
approve → paid $19.63 → Monk rebill → money flow 19.63 out / 19.63 back), all pages 200. Nothing newly broken.
Still mocked: same list as below. Open risk unchanged: set `MONGODB_URI` on Vercel.
Also: someone pushed `f4ab3f2 Fontend V1` straight to main (Flask `Backend/app.py` + `Frontend/templates/*.html`).
Merged it into integration as-is. It's separate from the Next app and not wired to it. `vercel.json` pins
`framework: nextjs`, so the Vercel build ignores it. Build still passes with it in.

## 2026-12-05 17:40 UTC (re-merge #1)

New: agent-a (Oasis redacted personal charges, Coder template, time-series activity chart, after() fallback),
agent-c (docs), agent-d (checkout confirmation with real outcome + `/qr`, policy → receipt link). All merged clean.
Build passes, tsc clean, tests 156/156, `npm run e2e` 9/9 (new Oasis step) with zero keys,
HTTP loop (checkout → unsure text → Y → policy cut → approve → paid → Monk rebill → money flow) passes. `/qr` 200.
Nothing newly broken. Still mocked: same list as below.

## 2026-12-05 17:36 UTC

**Merged:** agent-a, agent-b, agent-c, agent-d (agent-a already carried earlier merges of b/c/d).
Conflicts: `docs/sponsors.md` (kept both sides), `lib/policy/sandbox/runner.generated.ts` (regenerated with
`node lib/policy/sandbox/build.mjs`). `lib/scoring/` is byte-identical to agent-b. `package.json` is agent-a's.

**Build:** `npm run build` passes. `tsc --noEmit` clean. `npm test` 153/153.

### What works (verified, DEMO_MODE=true, zero keys, no MONGODB_URI)
- `npm run e2e`: seed → 20 charges scored → work-check texts → Y reply → policy → payout + ledger row →
  dashboard stats → manager hold + approve (double-approve blocked) → personal charges ignored. All 8 steps pass.
- Over HTTP (`next start`):
  1. `/checkout` buy (Staples cart) → `/api/charge` → scored **unsure** → "Work expense? Reply Y or N" (mock text)
  2. `Y` to `/api/sms` → policy pays paper + markers, cuts the snacks ($19.63 of $36.62) → weekend rule holds it for a manager
  3. approve (dashboard / `POST /api/approve`) → Stripe payout (mock) → ledger → "Paid back $19.63 of $36.62, snacks excluded"
  4. tag client (`POST /api/rebill`) → Monk rebill invoice (mock) → `/rebills` money flow shows out = back in
  5. `/api/stream` pushes change events → dashboard refreshes live (polling mode on the in-memory db)
- Pages 200: `/`, `/checkout`, `/policy`, `/policy/receipt`, `/backtest`, `/backtest/decisions`, `/rebills`.

### Integration fixes made here
- `lib/memdb.ts` + `lib/db.ts`: no `MONGODB_URI` → seeded in-memory Mongo. This is what makes DEMO_MODE need zero keys.
- `/api/charge`: an itemized cart now counts as a receipt **for scoring too** (was only used by policy).
- `/api/charge`: in DEMO_MODE an unknown phone scores as the demo employee (`DEMO_EMPLOYEE_ID`, default `emp_priya`),
  so a judge can type their own number at `/checkout` instead of getting a 404.
- `/checkout`: CVS toilet paper/soap cart → Staples paper/markers/snacks cart. The CVS cart scored *personal*
  for every seeded employee, so the headline buy never reached a text (agent C's break #1).

### What's mocked in DEMO_MODE
Twilio (texts land in `messages`, shown on the dashboard), Stripe/Coinbase payouts (realistic ids), Monk invoices,
Gemini explainer on the charge path, receipt photo vision, Archil time machine (`mock:` paths), Nimble market prices,
You.com / Cognee (in-process fallbacks). Mongo is in-memory when `MONGODB_URI` is unset.

### Known issues / risks
- **Vercel + no MONGODB_URI:** the in-memory db lives per serverless instance. Charge and dashboard can land on
  different instances and disagree. For the deployed demo set `MONGODB_URI` (only "key" that matters) and keep
  `DEMO_MODE=true`. Locally with `next start`, zero keys is fully reliable.
- Scoring is time-sensitive: on a weekday the Staples cart may score **work** for Priya/Jordan (instant payback,
  no Y step) instead of unsure. Today (Sat) it's unsure for Priya/Jordan, personal for Maya.
- Weekend policy rule sends every Saturday reimbursement to manager approval. No `MANAGER_PHONE` → approve on the dashboard.
- Monk rebill only fires automatically when the charge has a client tag (calendar/Cognee); otherwise tag it from `/rebills` or `POST /api/rebill`.
- Latency panel: the reply path above took ~14.7s because a human (me) was in the loop; system time per stage is in `/api/latency`.

## WhatsApp channel (2026-12-05)
- New: Twilio WhatsApp sandbox alongside SMS. `/checkout` toggle + one-tap join link/QR, per-phone channel,
  `/api/whatsapp` webhook (same handler as `/api/sms`), channel badges on `/demo`. Setup + real-phone steps: `docs/whatsapp.md`.
- Works: full loop over WhatsApp locally (checkout → work check on WhatsApp → Y → paid → stage shows WhatsApp badges);
  9 new tests, 168 passing.
- Needs from a human: Vercel env (`TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_WHATSAPP_FROM`, `TWILIO_SANDBOX_CODE`),
  the sandbox webhook pointed at `/api/whatsapp`, and the real-phone test.
- Mocked: SMS in DEMO_MODE stays simulated (`DEMO_REAL_SMS=1` for verified numbers). WhatsApp is real once configured.

## Four demo stores (2026-12-05)
- `/checkout/<store>`: corner-pharmacy (unsure → Y/N), paperline (auto-approved), bayside-grill (client dinner,
  beers cut), night-owl (cocktails blocked: alcohol). `/checkout` is a store picker. CVS/Carbone are gone.
- Buyer pays with their own Visa •••• 4242. Phone is required (leading 1 dropped automatically).
- Confirmation polls `/demo/api/state?id=` every 1.5s and settles on its own; on-screen Y/N go through
  `/demo/api/reply` (keyed by charge, not phone).
- `/demo` hub: 4 store QRs (production URL), live feed, stopwatch, paid-back counter.
- Regression script: 15 checks, all stores on an iPhone 13 viewport.
