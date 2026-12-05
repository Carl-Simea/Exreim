# agent D: policy engine, receipts, backtest, time machine, checkout

Owns:
- `lib/policy/`
- `app/policy/`, `app/checkout/`, `app/backtest/`, `app/qr/`
- `lib/sponsors/nimble.ts`, `lib/sponsors/archil.ts`

Tests: `npx tsx --test lib/policy/__tests__/*.test.ts` (61 passing)

## Pages

| Route | What |
| --- | --- |
| `/policy` | Plain-English policy → Gemini → rule cards with ambiguity warnings. Live per diem (Nimble). |
| `/policy/receipt` | Receipt vision: the photo gets green/red/amber boxes per line with the reason. |
| `/backtest` | 60 days of charges replayed against any policy text, live as you type. Archil sandbox verify. |
| `/backtest/decisions` | Decision time machine: every frozen input, plus a **Replay decision** button. |
| `/checkout` | Demo CVS checkout (phone) → `/api/charge` → confirmation with the real reimbursement outcome. |
| `/qr` | QR code to `${NEXT_PUBLIC_APP_URL}/checkout`. Dependency-free encoder, verified with jsQR. |

## Contract for other agents

```ts
import { checkPolicy, recordDecision } from "@/lib/policy/check";
await checkPolicy(tx)            // active rules + employee's last 14 days + live market price, snapshotted to the time machine
await checkPolicy(tx, lineItems) // after parseReceipt()
checkPolicy(tx, items, rules, ctx) // sync, pure; call recordDecision({ tx, items, rules, ctx, result, calendar, score }) yourself
```

Result shape: `{ status, allowed, amount, approvedAmount, excluded[], flags[], needsReceipt, category, perDiemCity, fairness, reason, message }`.
- `status` is `"approved"`, `"partial"`, `"flagged"` or `"rejected"`.
- **Pay `approvedAmount` only when `allowed` is true** (status approved or partial).
- `flagged` means hold it: don't pay yet. Flagged results still carry an `approvedAmount`, so check `allowed`.
- Pass `timestamp` on the tx. Weekend and trip rules need it.
- `needsReceipt: true` means ask for a photo, then call `checkPolicy(tx, receipt.items)`.
- `fairness` is set for hotels and flights: `{ paidPerUnit, marketPerUnit, pct, verdict: "fair"|"high", source }`.
- `parseReceipt(image, mime)` returns line items, each with an optional `box` (`[ymin, xmin, ymax, xmax]`, 0-1000).
- The policy doc lives in agent A's `policy` collection, `_id: "active"`.
- Snapshot calendar match and score breakdown: `recordDecision` looks up `decisions` by `transactionId` when you
  don't pass them.

## Mongo collections I write
- `policy` (`_id: "active"`)
- `perDiemCache`, `marketPriceCache`
- `decisionSnapshots` (time machine index)

## Progress

### Phase 1
- [x] compile, check, receipt, policy page, checkout

### Phase 2
- [x] deeper rules: category caps, daily and trip totals, per diem (NYC/Chicago/SF/LA), banned items, weekend,
      receipt threshold, uncategorized
- [x] mixed receipts: work vs personal split, tax spread proportionally
- [x] backtest page with live rerun
- [x] policy page rule cards and ambiguity warnings
- [x] checkout polish: confirmation screen with the real outcome (paid / trimmed / held / texted), zod-validated
      response, 404/429 messages
- [x] `/qr`
- [x] tests for every rule type

### Phase 3 (sponsors)
- [x] **Gemini**:
  - receipt vision returns `box_2d` per line, validated by code
  - `/policy/receipt` draws the boxes with reasons
  - code-drawn sample receipt is the mock
- [x] **Nimble**:
  - fairness check for hotels and flights (live travel search → trimmed median, cached 24h)
  - "paid $312, market $289, within policy", or the charge is held over `marketCheckPct`
  - estimate model is the mock
- [x] **Archil**:
  - time machine: snapshot of the full decision context on the disk, replay in a sandbox with a diff, plus "what
    today's policy would do"
  - sandboxed backtests, receipt storage
- [x] `docs/sponsors.md` sections
