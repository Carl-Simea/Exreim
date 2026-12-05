# lib/scoring

```ts
import { scoreTransaction } from "@/lib/scoring";
import { explainTransaction } from "@/lib/scoring/explain";

const result = scoreTransaction(tx, { calendarEvents, trips, office, feedback, receipts });
// { score, tier: "work" | "unsure" | "personal", signals: string[], reason, breakdown }

const { reason, source } = await explainTransaction(tx, result); // gemini for "unsure" only
```

Weights: calendar 0.35, work trip 0.20, near office in work hours 0.15, merchant type 0.10,
past Y/N feedback 0.10, email receipt 0.10. Tiers: >= 0.8 work, >= 0.4 unsure, else personal.

- `context.receipts` is optional (`{ merchant, amount?, timestamp? }[]`); no receipts = 0 for that signal.
- No feedback history for a merchant = neutral 0.5.
- `office.timeZone` (IANA) sets how work hours are read; defaults to UTC.
- explain.ts needs `GEMINI_API_KEY` and `@google/generative-ai` (loaded lazily, so a missing
  package just falls back to the template). Model: `GEMINI_MODEL` or `gemini-2.5-flash`.

Tests: `npx tsx --test lib/scoring/__tests__/*.test.ts`
