# agent D: policy engine, checkout, backtest

Owns `lib/policy/`, `app/policy/`, `app/checkout/`, `app/backtest/`, `app/qr/`, `lib/sponsors/nimble.ts`, `lib/sponsors/archil.ts`.

Tests: `npx tsx --test lib/policy/__tests__/*.test.ts`

## Contract for other agents

```ts
import { checkPolicy } from "@/lib/policy/check";
await checkPolicy(tx)            // loads active rules + employee's last 14 days from Mongo
await checkPolicy(tx, lineItems) // after parseReceipt()
checkPolicy(tx, items, rules, ctx) // sync, pure
```
Result: `{ status: "approved"|"partial"|"flagged"|"rejected", allowed, amount, approvedAmount, excluded[], flags[], needsReceipt, category, perDiemCity, reason, message }`
- `allowed` = pay `approvedAmount` now (approved or partial). **Pay `approvedAmount`, not `tx.amount`.**
- `flagged` = don't pay yet. `needsReceipt: true` means ask for a photo, then call `checkPolicy(tx, receipt.items)`.
- Policy doc lives in agent A's `policy` collection: `{ companyId, text, rules, source, warnings, updatedAt }`.

## Phase 2 progress

- [x] deeper rules: category caps, daily + trip totals, GSA-style per diem (NYC/Chicago/SF/LA), banned items (alcohol, tobacco, gift cards), weekend rule, receipt threshold, uncategorized handling
- [x] mixed receipts: personal items (or vision `purpose: "personal"`) stripped, tax spread proportionally
- [x] ledger: trips detected from charge locations, running daily/trip totals
- [x] `checkPolicy(tx)` async overload so agent C's one-arg call works
- [x] 33 tests across every rule type
- [ ] receipt vision tags items work/personal
- [ ] policy page: rule cards + ambiguity warnings, dark theme
- [ ] backtest page
- [ ] checkout polish + /qr
- [ ] Nimble live per diem (cached in Mongo), Archil receipt storage + backtest sandbox
