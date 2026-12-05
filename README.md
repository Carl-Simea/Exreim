# Instant Reimbursement Agent

AI that spots your work expenses and pays you back instantly.

## Run

```bash
cp .env.example .env.local   # fill in MONGODB_URI at minimum
npm install
npm run seed                 # wipes + seeds mongo (npm run seed -- --dry to preview)
npm run dev
```

## Contracts between agents

- `lib/types.ts`: shared types. `Transaction` is fixed; seed inserts everything as `status: "new"`.
- `lib/db.ts`: `collections()` returns typed `employees, transactions, policy, decisions, feedback` (+ `companies`, `calendar`).
- **Decisions** (one per transaction, unique on `transactionId`) drive the dashboard:
  `{ transactionId, employeeId, tier: "work"|"unsure"|"personal", score?, reason, signals: string[], createdAt, paidAt?, amountPaid? }`
  - tier tag, reason and signal chips come from here
  - "paid back today" sums `amountPaid` (or the txn amount) for decisions with `paidAt` since midnight NY
- Seeded policy doc is a placeholder; `lib/policy` owns its real shape.

Seed data: Acme Analytics, 3 NYC employees (Maya, Jordan, Priya), 60 days of charges, calendar
with client dinners that line up with restaurant charges, and Maya's Chicago trip (Tue-Thu ~2 weeks ago).
