// You.com search adapter: identifies merchants the lookup table and vector search don't know.
// Real API when YOU_API_KEY is set, otherwise a small mock so the flow still works in the demo.
// Endpoint is configurable (YOU_API_URL) because docs couldn't be verified from the build box.
import { z } from "zod";

export const YOU_BADGE = { sponsor: "You.com", label: "Merchant lookup by You.com" } as const;

const URL = process.env.YOU_API_URL || "https://ydc-index.io/v1/search";

export type SearchHit = { title: string; description: string; url?: string };

const Hit = z
  .object({
    title: z.string().catch(""),
    description: z.string().optional(),
    snippets: z.array(z.string()).optional(),
    url: z.string().optional(),
  })
  .passthrough();

// v1 shape {results:{web:[...]}} and legacy {hits:[...]}
const V1 = z.object({ results: z.object({ web: z.array(Hit) }) });
const Legacy = z.object({ hits: z.array(Hit) });
type HitT = z.infer<typeof Hit>;

function hitsFrom(json: unknown): HitT[] {
  const v1 = V1.safeParse(json);
  if (v1.success) return v1.data.results.web;
  const legacy = Legacy.safeParse(json);
  return legacy.success ? legacy.data.hits : [];
}

/** Public You.com results page for a query: what the source card links to when a hit has no URL. */
export function youSearchUrl(query: string): string {
  return `https://you.com/search?q=${encodeURIComponent(query)}`;
}

export function youConfigured(): boolean {
  return Boolean(process.env.YOU_API_KEY);
}

export async function youSearch(query: string, opts: { timeoutMs?: number; retries?: number } = {}): Promise<SearchHit[]> {
  const key = process.env.YOU_API_KEY;
  if (!key) return youMock(query);
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 4000);
    try {
      const res = await fetch(`${URL}?query=${encodeURIComponent(query)}&count=5`, {
        headers: { "X-API-Key": key },
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`you.com ${res.status}`);
      if (!res.ok) return []; // 4xx: don't retry, just no hits
      const items = hitsFrom(await res.json());
      return items.map((h) => ({
        title: h.title,
        description: [h.description, ...(h.snippets ?? [])].filter(Boolean).join(" "),
        url: h.url,
      }));
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("you.com failed");
}

// Mock: guesses from words in the descriptor so unknown merchants still get a plausible category.
export function youMock(query: string): SearchHit[] {
  const q = query.toLowerCase();
  const guesses: [RegExp, string][] = [
    [/dumpling|noodle|ramen|sushi|taco|grill|kitchen|bistro|bbq|pizza|thai|pho/, "restaurant, dining menu, lunch and dinner"],
    [/boot|outfit|vintage|boutique|gift|souvenir/, "shop store boutique gifts"],
    [/spa|salon|nail|massage/, "day spa salon massage"],
    [/conf|summit|days|expo/, "conference registration tickets"],
  ];
  const hit = guesses.find(([re]) => re.test(q));
  if (!hit) return [];
  const name = query.replace(/\s+(restaurants?|misc|merchandise|retail|lodging|.*stores?)$/i, "").trim();
  return [{ title: name, description: `${hit[1]}. ${hit[1]}.`, url: youSearchUrl(query) }];
}
