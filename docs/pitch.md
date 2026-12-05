# Pitch

## 60-second pitch

> Raise your hand if you've paid for something for work with your own card and never got the money back.
>
> That's most people. Today you save the receipt, write an expense report at the end of the month, wait for your manager,
> wait for finance, and get paid back weeks later. Companies spend about $58 processing each expense report. And small stuff,
> like toilet paper for the office, never gets filed at all.
>
> Exreim is an AI agent that watches your card and pays you back in seconds.
>
> When a charge lands, it checks your calendar, your trips, where you were, what the store sells, and what you said last time.
> If it's clearly work, it checks company policy and pays you. If it's not sure, it sends one text: "Reply Y or N." If it's
> personal, it stays out of it.
>
> Finance writes the policy in plain English. Gemini turns it into rules they can read. But the AI never decides money:
> caps and limits are plain code, and every payout hits a ledger before it moves.
>
> On held-out data it's 97.7% precise on work charges and only asks about 1 in 9. Charge to paid back takes under a
> second in our demo, under 5 with real Stripe and Twilio.
>
> No receipts. No reports. You get paid back before you leave the store. Let me show you.

(About 150 words, 60 seconds at a normal pace.)

## 30-second demo script

**Setup before judges walk up:** `/demo` open on the big screen, `DEMO_MODE=true`, hit **Start demo** once so the board is
fresh. Have a demo phone number ready (the seeded employees are `555-555-0101` Maya, `0102`, `0103`; the checkout only
knows seeded numbers). If you're showing the real text on a phone, put that phone's number on Maya in the seed first.

| time | what you do | what you say |
|---|---|---|
| 0-5s | Point at the QR | "Scan this. You're an employee buying supplies for the office." |
| 5-12s | Judge scans, sees the CVS cart (toilet paper, soap, copy paper), enters the demo number, taps Pay | "Toilet paper. Your own card. Normally that's an expense report." |
| 12-18s | Charge appears on the board in **Unsure** | "The agent saw it. CVS is usually personal, but this is office stuff, so it's not sure. It asks." |
| 18-24s | Text arrives: "Was the $33.66 at CVS for work? Reply Y or N." Judge replies **Y** (or tap Y in the dashboard's Employee view) | "One text. Reply Y." |
| 24-30s | **Paid back** counter ticks up, flash, "Latest payout +$33.66" | "Paid back. That was the whole expense report." |

If the charge lands in **Work** instead of Unsure, skip the text: "It was sure enough to just pay you." If it lands in
**Personal**, open the dashboard Employee view and show the tap-to-answer flow; then say "it only asks when it's not sure."

## Likely judge questions

**What if it pays for something personal?**
That's the failure we optimized against. Work precision is 97.7% on held-out data, and anything under the confidence bar
goes to a text, not a payout. Every payout is capped ($100 auto-pay limit, $400/day), logged in a ledger first, and
reversible in payroll. Finance can replay any decision exactly.

**Isn't the LLM deciding who gets money?**
No. Gemini reads things (policy text, receipt photos) and explains decisions. The scoring is a weighted model with
visible per-signal scores, and every dollar amount comes from plain TypeScript policy checks.

**How do you get the charges?**
In production, card-issuer webhooks (Ramp, Brex, Marqeta) or Plaid for personal cards. For the demo, our checkout page
posts the same payload a card webhook would.

**How do you know it's work without a receipt?**
Nine signals: calendar, trips, location, merchant type, time, role, ship-to address, repeat purchases, and past answers.
We only ask for a receipt when the policy needs line items, like over $75 or a mixed basket.

**What about fraud, like faking a calendar invite?**
Same exposure as an expense report today, but with more checks: caps, manager approval over $100, a fairness check on
hotels and flights against the market price, and a full audit trail.

**Who already does this?**
Ramp, Brex and Expensify do corporate cards and receipt matching. They still need the employee to submit or tag, and they
mostly cover company cards. We go after reimbursements on personal cards and remove the submit step entirely: the agent
decides and pays, and only asks when it has to.

**Doesn't this mean my company watches all my spending?**
No. Charges scored personal are handled inside an Oasis enclave and stored sealed. The company sees amount and date only;
the employee can open their own details.

**Who pays for it?**
The company, per active employee per month, like other spend tools. Pitch to finance: fewer reports to review, no receipt
chasing, client spend automatically rebilled.

**How fast is it really?**
Median about 80ms from charge to paid-back in demo mode with mocked Stripe and Twilio. With real APIs it adds a Stripe
confirm and two texts, still under 5 seconds. Waiting on a person to reply isn't counted as system time.

**What's the hardest case?**
Trips. A pharmacy stop on a work trip looks like personal shopping, and a vacation looks like a trip. We use the calendar,
the location and past answers together, and when they disagree we ask.

**What did the sponsors actually do?**
MongoDB is the whole backend and the live dashboard. Gemini compiles policy and reads receipts. Twilio is the Y/N text.
Stripe and Coinbase pay out. You.com identifies merchants. Cognee builds the client graph for rebills. Nimble checks hotel
prices. Archil snapshots decisions. Monk exports payouts and invoices clients. Oasis keeps personal charges private: they're
scored in an enclave and sealed, so your employer never sees your weekend. Coder runs the scoring agent in a governed workspace.
