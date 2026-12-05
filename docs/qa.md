# QA pass: four demo stores (live)

**URL:** https://exreim.vercel.app · **Build:** main `9654912` · **Run:** 2026-12-05 ~19:55 UTC · iPhone 13 viewport,
new random phone each purchase. Script: `stores.cjs` (integrator's scratchpad).

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Pays with personal card, never "company card" | ✅ | "Visa •••• 4242 · Your personal card" on every store, no "company card" on any page |
| 2 | Phone required, clear error, leading 1 dropped | ✅ | empty → "Enter your mobile number…", order not placed; typing `15551234567` → `(555) 123-4567` |
| 2b | Confirmation shows the number texted | ✅ | "Texted +1 (555) …" on every confirmation |
| 3 | Corner Pharmacy → unsure → on-screen **Y** → "Paid back $33.66 ✓" | ✅ | flipped 476ms after tap |
| 3b | Corner Pharmacy → on-screen **N** → "Marked personal" | ✅ | 261ms after tap |
| 3c | Reply from WhatsApp → screen updates on its own | ✅* | live run on `dbec085`: paid 189ms after the webhook. Now 403 for unsigned posts (TWILIO_TOKEN set), so a real phone is the only way to test it |
| 3d | Reply from SMS → screen updates on its own | ✅* | same: 927ms on `dbec085`, unsigned posts now 403 |
| 4 | Paperline → auto-approved | ✅ | "Paid back $51.69 ✓", no Y/N |
| 4b | Bayside Grill → partial, beers excluded | ✅ | "Paid back $67.86 ✓", "2× Draft IPA beer: alcohol is never reimbursed −$21.06" |
| 4c | Night Owl Bar → blocked with reason | ✅ | "Not reimbursed", "alcohol is never reimbursed" per cocktail |
| 5 | /demo hub: 4 QRs → live store URLs, feed, stopwatch, counter | ✅ | QRs → `exreim.vercel.app/checkout/{corner-pharmacy,paperline,bayside-grill,night-owl}`; counter 57→58 on a buy, same number as the dashboard; stopwatch ticks then stops at 00:03.02 |
| 6 | WhatsApp toggle only when env is set | ✅ | hidden with no env (earlier run), shown now that `TWILIO_WHATSAPP_FROM`/`TWILIO_SANDBOX_CODE` are set |
| 7 | Every page on a phone, no CVS | ✅ | 14 pages incl. all 4 stores, /demo, /phone: 200, no sideways scroll, no CVS/Carbone |
| 8 | No console errors | ✅ | only the test's own unsigned webhook posts (403, expected) |

\* verified on live before signature checking was switched on; same handler code now.

# Earlier QA pass: live Vercel deploy

**URL:** https://exreim.vercel.app · **Build:** main `c939b2e` · **Run:** 2026-12-05 18:50 UTC
**How:** a headless Chromium script drove the live site end to end (desktop 1440px and iPhone 13), with new
random phone numbers each run. The last 4 full runs on the live deploy all passed 11/11.

| # | Check | Result | Evidence (last live run) |
|---|---|---|---|
| 1 | Homepage/dashboard loads, no console errors | ✅ PASS | title "Exreim", 0 console errors, no db error screen |
| 2 | /qr shows a scannable code to the live /checkout | ✅ PASS | QR encodes `https://exreim.vercel.app/checkout`, link matches |
| 3 | /checkout, new random phone, toilet paper → on dashboard ≤3s | ✅ PASS | unknown phone auto-enrolled, charge on `/` after 737ms |
| 4 | Charge lands UNSURE, Y/N text sent (mocked + logged) | ✅ PASS | tier `unsure`, text "You spent $33.66 at CVS Pharmacy. Work expense? Reply Y or N" |
| 5 | Reply Y → policy → payout → "paid back" → counter up | ✅ PASS | tapped **Y** on the checkout text, payout `paid` $33.66, "Paid back $33.66…", paid count 54 → 55 |
| 6 | Sneaks: beer blocked w/ reason, gift card blocked, Netflix personal + hidden | ✅ PASS | beer: blocked, "alcohol is never reimbursed"; gift card: blocked, "gift cards are never reimbursed"; Netflix: personal, sealed by Oasis, the word "Netflix" is not on the company dashboard |
| 7 | Client dinner: receipt boxes + Monk rebill | ✅ PASS | receipt drawn with per-line boxes (beer cut red), real Monk rebill invoice `RB-20261205-…` to Northwind |
| 8 | /demo stage: stopwatch starts/stops, signals animate | ✅ PASS | ticking 2.58s → 3.55s, stopped at 3.83s when paid, signal bars animate in |
| 9 | Demo reset | ✅ PASS | stage cleared, earlier charge gone, data reseeded (54 paid back) |
| 10 | Every page works on a phone | ✅ PASS | 11 pages at 390px: all 200, no sideways scroll, nothing off-screen |
| 11 | No "Lars"/placeholder text, product name is Exreim | ✅ PASS | every page title says Exreim; no Lars / lorem / TODO / placeholder / old name |

Pages checked: `/`, `/demo`, `/try`, `/checkout`, `/qr`, `/policy`, `/policy/receipt`, `/policy/receipt?sample=dinner`,
`/backtest`, `/backtest/decisions`, `/rebills`.

## Fails found and fixed along the way
- **Live charges scored personal:** `DEMO_MODE` wasn't set on Vercel. It now defaults to on when running on
  Vercel (set `DEMO_MODE=false` to go real). Locally and in tests it stays off unless you set it.
- **No /demo, no reset, no sneak flow:** built /demo + /api/demo, then merged agent-d's stage, which landed
  at the same time. The stage is wired to the real pipeline: it follows the charge after the Y reply, so the
  stopwatch stops on the real payout. Reset reseeds the data too. My self-serve version moved to `/try`.
- **Texts are mocked in DEMO_MODE, so nobody could reply Y:** the checkout confirmation now shows the text with
  **Y / N** buttons. They go through the same reply handler as a real SMS.
- **Sneak items:** beer and gift card are sent as "the employee says it's work", so policy has to block
  them. Netflix is sent as an online subscription (no store location, no cart). It scores personal and Oasis
  seals it.
- **Client dinner:** it scored personal on a Saturday. It's now on the buyer's calendar ("Dinner w/ Northwind
  CFO") and scored on calendar + receipt. Policy still cuts the drinks, and Monk rebills the client for real.
- **Phone layout:** the stage didn't stack on phones, and the backtest filters ran off-screen. Both fixed.
- **Stale weekend warning:** it showed on the stage in DEMO_MODE. Hidden now, since DEMO_MODE turns the
  weekend rule off.
- **Grammar:** "gift cards is never reimbursed" now reads "gift cards are never reimbursed".
- **Naming:** "Instant Reimbursement" is now **Exreim** everywhere. "Lars" was only ever a branch name
  (`lars-ui`), never on a page.

## Screenshots (live)
- Stage after a paid charge: `docs/qa/stage-paid.png`
- Stage, client dinner with boxes + Monk: `docs/qa/stage-dinner.png`
- Checkout after tapping Y: `docs/qa/checkout-paid.png`
- Beer sneak on checkout: `docs/qa/sneak-beer.png`
- /demo on a phone: `docs/qa/m_demo.png`

## Notes
- Texts, Stripe/USDC payouts, Monk invoices, the Gemini explainer and Archil snapshots are mocked in DEMO_MODE.
  Scoring, policy, the ledger, the Oasis sealing logic and the dashboard data are real.
- Re-run the pass: `node qa.cjs https://exreim.vercel.app` (Playwright). The script is in the integrator's scratchpad, not in the repo.

## WhatsApp channel (main `8ef0bd9`, live)
| Check | Result |
|---|---|
| Full 11-item pass above, re-run after the WhatsApp change | ✅ 11/11 |
| Buy with `whatsapp: true` → work check logged on the WhatsApp channel | ✅ "You spent $33.66 at CVS Pharmacy. Work expense? Reply Y or N" |
| `POST /api/whatsapp` from `whatsapp:+1…` with "Y" → paid | ✅ paid $33.66, "Paid back…" sent on WhatsApp |
| `/demo` shows the channel per message | ✅ WhatsApp badges (verified locally with a screenshot; live state API returns `channel`) |
| Real phone over real WhatsApp | ⏳ needs Twilio env vars on Vercel + sandbox webhook, see `docs/whatsapp.md` |

Live texts are still "simulated" because Vercel has no Twilio keys yet. The /checkout toggle shows up once
`TWILIO_WHATSAPP_FROM` + `TWILIO_SANDBOX_CODE` are set.
