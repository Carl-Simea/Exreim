# agent C: notify + payout

Owns `lib/notify/`, `lib/payout/`, `app/api/sms/`, `app/api/charge/`, `app/api/approve/`.

## Phase 2 progress

- [ ] MMS receipts (over $75 or mixed purchase -> ask for photo -> `parseReceipt` -> pay approved amount)
- [ ] manager approvals over the auto-pay limit (SMS Y/N + `app/api/approve`)
- [ ] ledger: every payout is a row in `payouts` before money moves
- [ ] safety: idempotency, daily cap from ledger, twilio signature, per-phone rate limit
- [ ] clear texts for every outcome
- [ ] USDC rail on Base Sepolia via CDP (Stripe stays default)
- [ ] tests with twilio + stripe mocked
