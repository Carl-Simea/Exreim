/**
 * Nimble adapter: live GSA per diem rates by city, pulled through Nimble's web data API
 * and cached in MongoDB (collection `perDiemCache`, 7 days). Falls back to the hardcoded
 * table in lib/policy/cities.ts when NIMBLE_API_KEY is missing or anything fails.
 *
 *   POST https://sdk.nimbleway.com/v2/extract   Authorization: Bearer $NIMBLE_API_KEY
 *   { url, formats: ["html"], render: false, country: "US" }  ->  { status, data: { html, markdown } }
 *
 * Target page: GSA's per diem API for the city (JSON), e.g.
 *   https://api.gsa.gov/travel/perdiem/v2/rates/city/Chicago/state/IL/year/2027?api_key=DEMO_KEY
 *
 * Code parses the numbers (no LLM) and rejects anything outside sane ranges.
 */
import { z } from "zod";
import { PER_DIEM } from "@/lib/policy/cities";
import { AIRPORTS, estimateMarket, marketKey, robustMedian, type MarketQuery } from "@/lib/policy/market";
import { MarketPrice, type CityKey, type PerDiemRate, type PerDiemRates } from "@/lib/policy/types";

const BASE_URL = process.env.NIMBLE_BASE_URL || "https://sdk.nimbleway.com";
const TTL_MS = 7 * 86_400_000;
const CITIES: Record<CityKey, { city: string; state: string; match: RegExp }> = {
  nyc: { city: "New York", state: "NY", match: /new york/i },
  chicago: { city: "Chicago", state: "IL", match: /chicago/i },
  sf: { city: "San Francisco", state: "CA", match: /san francisco/i },
  la: { city: "Los Angeles", state: "CA", match: /los angeles/i },
};

export const nimbleConfigured = () => Boolean(process.env.NIMBLE_API_KEY);

export type PerDiemLookup = {
  rates: PerDiemRates;
  /** "nimble" when at least one city came from a live/cached Nimble pull */
  source: "nimble" | "table";
  fetchedAt: string | null;
  log: string[];
};

// ---------- Nimble extract ----------

const ExtractResponse = z.object({
  status: z.string(),
  data: z.object({ html: z.string().optional(), markdown: z.string().optional() }).loose(),
});

async function nimbleExtract(url: string, timeoutMs = 8000, render = false): Promise<string> {
  const key = process.env.NIMBLE_API_KEY;
  if (!key) throw new Error("NIMBLE_API_KEY not set");
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}/v2/extract`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ url, formats: ["html"], render, country: "US" }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`nimble ${res.status}`);
      const parsed = ExtractResponse.safeParse(await res.json());
      if (!parsed.success) throw new Error("nimble: unexpected response shape");
      if (parsed.data.status !== "success") throw new Error(`nimble status ${parsed.data.status}`);
      const body = parsed.data.data.html ?? parsed.data.data.markdown;
      if (!body) throw new Error("nimble: empty page");
      return body;
    } catch (e) {
      lastErr = e;
      if (attempt === 0 && /\b(429|5\d\d)\b|timeout|aborted/i.test(String(e))) await new Promise((r) => setTimeout(r, 500));
      else break;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

// ---------- GSA JSON parsing ----------

const GsaResponse = z.object({
  rates: z.array(
    z.object({
      rate: z.array(
        z.object({
          city: z.string(),
          meals: z.coerce.number(),
          standardRate: z.union([z.string(), z.boolean()]).optional(),
          months: z.object({ month: z.array(z.object({ value: z.coerce.number(), number: z.coerce.number() })) }),
        }),
      ),
    }),
  ),
});

/** Pull the GSA JSON out of whatever wrapper the page came back in, and read lodging + meals. */
export function parseGsaRates(page: string, key: CityKey, now = new Date()): Omit<PerDiemRate, "source" | "fetchedAt"> | null {
  const start = page.indexOf("{");
  const end = page.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let json: unknown;
  try {
    json = JSON.parse(page.slice(start, end + 1).replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  } catch {
    return null;
  }
  const parsed = GsaResponse.safeParse(json);
  if (!parsed.success) return null;
  const all = parsed.data.rates.flatMap((r) => r.rate);
  const entry = all.find((r) => CITIES[key].match.test(r.city) && String(r.standardRate) !== "true") ?? all.find((r) => CITIES[key].match.test(r.city));
  if (!entry) return null;
  const month = now.getMonth() + 1;
  const lodging = entry.months.month.find((m) => m.number === month)?.value ?? Math.max(...entry.months.month.map((m) => m.value));
  const meals = entry.meals;
  // sanity: refuse numbers that can't be a US city per diem
  if (!(lodging >= 60 && lodging <= 1000 && meals >= 40 && meals <= 200)) return null;
  return { lodging, meals };
}

function gsaUrl(key: CityKey, now = new Date()): string {
  const fy = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear(); // FY starts Oct 1
  const c = CITIES[key];
  const apiKey = process.env.GSA_API_KEY || "DEMO_KEY";
  return `https://api.gsa.gov/travel/perdiem/v2/rates/city/${encodeURIComponent(c.city)}/state/${c.state}/year/${fy}?api_key=${apiKey}`;
}

// ---------- cache ----------

type CacheDoc = { city: CityKey; lodging: number; meals: number; fetchedAt: string };
const mem = globalThis as unknown as { __perDiemCache?: Map<CityKey, CacheDoc> };
mem.__perDiemCache ??= new Map();

async function cacheCollection() {
  if (!process.env.MONGODB_URI) return null;
  const { getDb } = await import("@/lib/db");
  return (await getDb()).collection<CacheDoc>("perDiemCache");
}

async function readCache(): Promise<Map<CityKey, CacheDoc>> {
  const out = new Map(mem.__perDiemCache);
  try {
    const col = await cacheCollection();
    if (col) for (const d of await col.find({}, { projection: { _id: 0 } }).toArray()) out.set(d.city, d);
  } catch (e) {
    console.error("[nimble] cache read failed", e);
  }
  return out;
}

async function writeCache(doc: CacheDoc) {
  mem.__perDiemCache!.set(doc.city, doc);
  try {
    const col = await cacheCollection();
    if (col) await col.updateOne({ city: doc.city }, { $set: doc }, { upsert: true });
  } catch (e) {
    console.error("[nimble] cache write failed", e);
  }
}

// ---------- public ----------

function toLookup(cache: Map<CityKey, CacheDoc>, log: string[]): PerDiemLookup {
  const rates: PerDiemRates = {};
  let newest: string | null = null;
  for (const key of Object.keys(PER_DIEM) as CityKey[]) {
    const c = cache.get(key);
    if (c) {
      rates[key] = { lodging: c.lodging, meals: c.meals, source: "nimble", fetchedAt: c.fetchedAt };
      if (!newest || c.fetchedAt > newest) newest = c.fetchedAt;
    } else {
      rates[key] = { lodging: PER_DIEM[key].lodging, meals: PER_DIEM[key].meals, source: "table" };
    }
  }
  return { rates, source: newest ? "nimble" : "table", fetchedAt: newest, log };
}

/** Cached rates only: instant, never hits the network. Use this on page loads. */
export async function getCachedPerDiemRates(): Promise<PerDiemLookup> {
  return toLookup(await readCache(), []);
}

export function perDiemStale(l: PerDiemLookup): boolean {
  return !l.fetchedAt || Date.now() - Date.parse(l.fetchedAt) > TTL_MS;
}

/** Re-pull every city through Nimble (skips fresh ones unless forced). Never throws. */
export async function refreshPerDiemRates(force = false): Promise<PerDiemLookup> {
  const log: string[] = [];
  const cache = await readCache();
  if (!nimbleConfigured()) {
    log.push("NIMBLE_API_KEY not set: using the hardcoded GSA-style table");
    return toLookup(cache, log);
  }
  await Promise.all(
    (Object.keys(CITIES) as CityKey[]).map(async (key) => {
      const hit = cache.get(key);
      if (!force && hit && Date.now() - Date.parse(hit.fetchedAt) < TTL_MS) return;
      try {
        const page = await nimbleExtract(gsaUrl(key));
        const rate = parseGsaRates(page, key);
        if (!rate) {
          log.push(`${PER_DIEM[key].label}: couldn't read rates from the GSA page, kept ${hit ? "cached" : "table"} values`);
          return;
        }
        const doc: CacheDoc = { city: key, ...rate, fetchedAt: new Date().toISOString() };
        await writeCache(doc);
        cache.set(key, doc);
        log.push(`${PER_DIEM[key].label}: $${rate.lodging} lodging, $${rate.meals} meals (live via Nimble)`);
      } catch (e) {
        log.push(`${PER_DIEM[key].label}: Nimble failed (${e instanceof Error ? e.message : String(e)}), kept ${hit ? "cached" : "table"} values`);
      }
    }),
  );
  return toLookup(cache, log);
}

// ---------- market prices (fairness check) ----------
//
// For hotels and flights, Nimble renders a public travel search for that city/route and
// date, code pulls every "$123" price off the page and takes a trimmed median inside sane
// bounds. Thin or failed pulls fall back to the deterministic estimate in lib/policy/market.ts.
// Cached per (kind, city/route, date) in MongoDB `marketPriceCache` for 24h.

const MARKET_TTL_MS = 86_400_000;
const HOTEL_SLUG: Record<CityKey, string> = { nyc: "New-York,NY", chicago: "Chicago,IL", sf: "San-Francisco,CA", la: "Los-Angeles,CA" };

type MarketCacheDoc = { key: string; price: MarketPrice; fetchedAt: string };
const marketMem = globalThis as unknown as { __marketCache?: Map<string, MarketCacheDoc> };
marketMem.__marketCache ??= new Map();

async function marketCollection() {
  if (!process.env.MONGODB_URI) return null;
  const { getDb } = await import("@/lib/db");
  return (await getDb()).collection<MarketCacheDoc>("marketPriceCache");
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}
/** search pages only price the future: past dates use the same weekday next week */
function searchDay(day: string, now = new Date()): string {
  const today = isoDay(now);
  let d = day;
  while (d < today) d = addDays(d, 7);
  return d;
}

export function marketSearchUrl(q: MarketQuery, now = new Date()): string {
  const day = searchDay(q.date, now);
  if (q.kind === "hotel") return `https://www.kayak.com/hotels/${HOTEL_SLUG[q.city]}/${day}/${addDays(day, Math.max(1, q.nights))}/1adults?sort=rank_a`;
  return `https://www.kayak.com/flights/${AIRPORTS[q.from][0]}-${AIRPORTS[q.to][0]}/${day}/${addDays(day, 3)}?sort=bestflight_a`;
}

/** every dollar price on the page. Code, not a model. */
export function parsePrices(page: string): number[] {
  const text = page.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ");
  return [...text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{2})?(?!\d)/g)].map((m) => parseFloat(m[1].replace(/,/g, "")));
}

async function readMarket(key: string): Promise<MarketCacheDoc | null> {
  const hit = marketMem.__marketCache!.get(key);
  if (hit) return hit;
  try {
    const col = await marketCollection();
    const d = col ? await col.findOne({ key }, { projection: { _id: 0 } }) : null;
    if (d) {
      const price = MarketPrice.safeParse(d.price);
      if (price.success) return { key, price: price.data, fetchedAt: d.fetchedAt };
    }
  } catch (e) {
    console.error("[nimble] market cache read failed", e);
  }
  return null;
}

async function writeMarket(doc: MarketCacheDoc) {
  marketMem.__marketCache!.set(doc.key, doc);
  try {
    const col = await marketCollection();
    if (col) await col.updateOne({ key: doc.key }, { $set: doc }, { upsert: true });
  } catch (e) {
    console.error("[nimble] market cache write failed", e);
  }
}

export type MarketLookup = { price: MarketPrice; cached: boolean; log: string[] };

/**
 * Live market price for a hotel night or a flight. Never throws: falls back to the estimate
 * model (source "estimate") when the key is missing, the pull fails or the sample is thin.
 */
export async function marketPrice(q: MarketQuery, opts: { timeoutMs?: number } = {}): Promise<MarketLookup> {
  const key = marketKey(q);
  const log: string[] = [];
  const hit = await readMarket(key);
  if (hit && Date.now() - Date.parse(hit.fetchedAt) < MARKET_TTL_MS) {
    return { price: { ...hit.price, units: q.kind === "hotel" ? q.nights : 1 }, cached: true, log: [`${q.label}: cached ${hit.price.source} price from ${hit.fetchedAt}`] };
  }
  const estimate = estimateMarket(q);
  if (!nimbleConfigured()) {
    log.push(`${q.label}: NIMBLE_API_KEY not set, using the market estimate model`);
    return { price: estimate, cached: false, log };
  }
  const url = marketSearchUrl(q);
  try {
    const page = await nimbleExtract(url, opts.timeoutMs ?? 12_000, true);
    const stats = robustMedian(parsePrices(page), q.kind);
    if (!stats) {
      log.push(`${q.label}: too few prices on the page, using the estimate`);
      return { price: estimate, cached: false, log };
    }
    const price: MarketPrice = { kind: q.kind, perUnit: stats.median, units: estimate.units, label: q.label, source: "nimble", sampleSize: stats.n, url };
    await writeMarket({ key, price, fetchedAt: new Date().toISOString() });
    log.push(`${q.label}: median ${stats.median} from ${stats.n} live prices via Nimble`);
    return { price, cached: false, log };
  } catch (e) {
    log.push(`${q.label}: Nimble failed (${e instanceof Error ? e.message : String(e)}), using the estimate`);
    return { price: estimate, cached: false, log };
  }
}

/** Cached live prices only, keyed by marketKey. For page loads and backtests: no network. */
export async function getCachedMarketPrices(): Promise<Record<string, MarketPrice>> {
  const out: Record<string, MarketPrice> = {};
  for (const [k, d] of marketMem.__marketCache!) out[k] = d.price;
  try {
    const col = await marketCollection();
    if (col) {
      const docs = await col.find({}, { projection: { _id: 0 } }).sort({ fetchedAt: -1 }).limit(2000).toArray();
      for (const d of docs) {
        const p = MarketPrice.safeParse(d.price);
        if (p.success) out[d.key] ??= p.data;
      }
    }
  } catch (e) {
    console.error("[nimble] market cache list failed", e);
  }
  return out;
}
