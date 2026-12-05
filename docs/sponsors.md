# Sponsors

One section per sponsor: what it does in the app, where the code lives, and why it's not a token integration.
Each adapter lives in `lib/sponsors/<name>.ts` and falls back to a realistic mock when keys are missing.

<!-- agent A: other sponsors' sections go here; keep Monk's section as is (agent C) -->

## Monk (agent C)

**What it does here.** Monk is AI accounts receivable for finance teams. We use it for both sides of the money:

1. **Money back in (AR).** When a reimbursed charge belongs to a client, we immediately raise a **client rebill
   invoice** in Monk: *"paid Maya $86.00 → invoice Northwind $86.00"*. The invoice covers exactly what we paid out,
   so policy exclusions (alcohol, over-cap amounts) are never passed on to the client. It has net-30 terms, a stable
   number (`RB-20261202-7F3A9C`), the receipt flag, and the evidence for why it's billable.
2. **Money out (AP).** Every payout also syncs to Monk as a payable finance-ops record, so finance never re-keys
   anything.

**How a charge becomes billable.** In order:
- Cognee's knowledge graph tag (agent B writes `decisions.billable`, e.g. Maya ↔ Acme rollout ↔ Uber).
- A manual tag from the dashboard (`POST /api/rebill`).
- A calendar match: a charge during "Dinner w/ Northwind exec team" is billable to Northwind.

Tags under 60% confidence never invoice a customer. Tagging a charge after it's paid rebills it then. Tagging it
before payment rebills it the moment it's paid.

**Where it's visible.** The **Money out, money back in** panel (`app/components/MoneyFlowPanel.tsx`, live on `/rebills`
and droppable into the dashboard). It shows:
- paid to employees vs rebilled to clients, with animated counters
- the recovery rate and net cost
- per-client totals
- each payout next to its invoice, with a **Powered by Monk** badge

**Files**
- `lib/sponsors/monk.ts`: adapter. Zod-validated `MonkInvoice` (AR) and `MonkRecord` (AP), bearer auth,
  `Idempotency-Key`, retries on 429/5xx, never throws.
- `lib/payout/rebill.ts`: rebill orchestration, one invoice per payout (unique index), money-flow summary.
- `lib/payout/billable.ts`: billable tag contract + calendar fallback.
- `app/api/rebill/route.ts`: `GET` summary, `POST` manual tag.
- `lib/payout/__tests__/rebill.test.ts`: 12 tests (calendar/Cognee/manual tags, idempotency, live retries,
  failures not counted as recovered).

**Keys.**
- Live: `MONK_API_KEY` plus `MONK_AR_INVOICE_URL` (invoices) and `MONK_EXPORT_URL` (payables). These are the endpoints
  from your Monk workspace.
- Mock: without keys, the identical validated payloads are stored in Mongo (`monk_invoices`, `monk_exports`), and the
  badge shows "demo".
- We couldn't verify a public write API for Monk (their documented MCP server is read-only), so endpoints are
  configured rather than hardcoded.

**Why it's unique.** Most expense tools stop at "employee got paid". This closes the loop on the money: the same
moment a client expense is reimbursed, the client is billed for it. The dashboard shows the company's real net cost,
not just its spend.

**Screenshot.** `docs/screenshots/monk-rebills.png` (desktop), `docs/screenshots/monk-rebills-mobile.png`.

![Monk rebills](screenshots/monk-rebills.png)
