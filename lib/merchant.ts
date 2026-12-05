// Raw card descriptor -> { name, category }.
// 1. Keyword map (instant, deterministic, so the demo never depends on the network).
// 2. If the keyword map doesn't recognize it and YDC_API_KEY is set, ask You.com search
//    and classify the result snippets.
// 3. Otherwise "other" (source: "fallback").
import type { Category, MerchantInfo } from "./types";

const KNOWN: [RegExp, string, Category][] = [
  [/MARRIOTT/, "Marriott", "hotel"],
  [/HILTON/, "Hilton", "hotel"],
  [/HYATT/, "Hyatt", "hotel"],
  [/SHERATON|WESTIN/, "Marriott (Sheraton/Westin)", "hotel"],
  [/HOLIDAY INN/, "Holiday Inn", "hotel"],
  [/AIRBNB/, "Airbnb", "hotel"],
  [/NETFLIX/, "Netflix", "streaming"],
  [/SPOTIFY/, "Spotify", "streaming"],
  [/HULU/, "Hulu", "streaming"],
  [/DISNEY ?PLUS|DISNEYPLUS/, "Disney+", "streaming"],
  [/HBO ?MAX/, "Max", "streaming"],
  [/STAPLES/, "Staples", "office_supplies"],
  [/OFFICE ?DEPOT|OFFICEMAX/, "Office Depot", "office_supplies"],
  [/WHOLEFDS|WHOLE FOODS/, "Whole Foods Market", "groceries"],
  [/TRADER JOE/, "Trader Joe's", "groceries"],
  [/KEY FOOD/, "Key Food", "groceries"],
  [/SAFEWAY|KROGER|PUBLIX|WEGMANS/, "Grocery store", "groceries"],
  [/UBER ?EATS|DOORDASH|GRUBHUB/, "Food delivery", "restaurant"],
  [/UBER/, "Uber", "transport"],
  [/LYFT/, "Lyft", "transport"],
  [/\bMTA\b|TAXI|CURB/, "Taxi / transit", "transport"],
  [/UNITED|DELTA|AMERICAN AIR|JETBLUE|SOUTHWEST/, "Airline", "travel"],
  [/AMTRAK/, "Amtrak", "travel"],
  [/STARBUCKS/, "Starbucks", "coffee"],
  [/BLUE BOTTLE/, "Blue Bottle Coffee", "coffee"],
  [/DUNKIN/, "Dunkin'", "coffee"],
  [/SQ \*JOES/, "Joe's Tavern", "restaurant"],
  [/SWEETGREEN/, "Sweetgreen", "restaurant"],
  [/CHIPOTLE/, "Chipotle", "restaurant"],
  [/SHAKE SHACK/, "Shake Shack", "restaurant"],
  [/PRET/, "Pret A Manger", "restaurant"],
  [/DIG INN|\bDIG\b/, "Dig", "restaurant"],
  [/PORTILLO/, "Portillo's", "restaurant"],
  [/CARBONE/, "Carbone", "restaurant"],
  [/LUKES LOBSTER/, "Luke's Lobster", "restaurant"],
  [/LEGAL SEA/, "Legal Sea Foods", "restaurant"],
  [/PIZZA|GRILL|TAVERN|DINER|BISTRO|KITCHEN|CAFE|SUSHI|TACO/, "", "restaurant"],
  [/\bAMC\b|REGAL/, "Movie theater", "entertainment"],
  [/TICKETMASTER|STUBHUB/, "Ticketmaster", "entertainment"],
  [/STEAM|PLAYSTATION|XBOX/, "Video games", "entertainment"],
  [/GITHUB/, "GitHub", "software"],
  [/AWS|AMAZON WEB/, "AWS", "software"],
  [/FIGMA|NOTION|SLACK|ZOOM|ATLASSIAN/, "Software subscription", "software"],
];

// Used to classify free text (You.com snippets).
const CATEGORY_WORDS: Record<Exclude<Category, "other">, string[]> = {
  hotel: ["hotel", "resort", "lodging", "suites", "inn"],
  office_supplies: ["office supplies", "office supply", "stationery", "printer", "paper"],
  travel: ["airline", "airlines", "flight", "railroad", "train"],
  transport: ["rideshare", "taxi", "ride", "transit"],
  software: ["software", "saas", "developer", "cloud"],
  restaurant: ["restaurant", "bar", "grill", "tavern", "dining", "menu", "pizza", "bistro"],
  coffee: ["coffee", "espresso", "cafe"],
  groceries: ["grocery", "supermarket", "market", "produce"],
  streaming: ["streaming", "subscription", "movies", "tv shows", "music"],
  entertainment: ["tickets", "cinema", "theater", "concert", "games"],
};

/** Strip card noise: store numbers, "SQ *", "TST*", ".COM" … */
export function normalizeMerchant(raw: string) {
  return raw
    .toUpperCase()
    .replace(/^(SQ|TST|SP|PY)\s*\*\s*/, "")
    .replace(/\.COM\b/g, "")
    .replace(/[#*,.]/g, " ")
    .replace(/\d+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Capitalize after start/space/hyphen only, so "JOE'S" -> "Joe's" (not "Joe'S")
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])(\w)/g, (_, p: string, c: string) => p + c.toUpperCase());

export function keywordLookup(raw: string): MerchantInfo | null {
  const up = raw.toUpperCase();
  for (const [re, name, category] of KNOWN) {
    if (re.test(up)) return { name: name || titleCase(normalizeMerchant(raw)), category, source: "keyword" };
  }
  return null;
}

function classifyText(text: string): Category {
  const t = text.toLowerCase();
  let best: Category = "other";
  let bestHits = 0;
  for (const [cat, words] of Object.entries(CATEGORY_WORDS)) {
    const hits = words.reduce((n, w) => n + (t.split(w).length - 1), 0);
    if (hits > bestHits) {
      best = cat as Category;
      bestHits = hits;
    }
  }
  return best;
}

// Docs list both hosts for the same v1 endpoint; try the documented api.you.com first.
const YOU_SEARCH_URLS = ["https://api.you.com/v1/search", "https://ydc-index.io/v1/search"];

async function youSearch(query: string, apiKey: string): Promise<any> {
  let lastErr: Error | undefined;
  for (const base of YOU_SEARCH_URLS) {
    try {
      const res = await fetch(`${base}?query=${encodeURIComponent(query)}&count=5`, {
        method: "GET",
        headers: { "X-API-Key": apiKey },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`You.com ${res.status} from ${new URL(base).host}`);
      return await res.json();
    } catch (err) {
      lastErr = err as Error;
    }
  }
  throw lastErr ?? new Error("You.com search failed");
}

// "Home - Blue Ribbon Brasserie - SoHo" -> "Blue Ribbon Brasserie"
const GENERIC_TITLE_PARTS = /^(home|homepage|welcome|official site|menu)$/i;
function nameFromTitle(title: string): string {
  const parts = title.split(/\s[|\-–:]\s|\|/).map((p) => p.trim()).filter(Boolean);
  return parts.find((p) => !GENERIC_TITLE_PARTS.test(p)) ?? "";
}

async function youLookup(raw: string, apiKey: string, city?: string): Promise<MerchantInfo | null> {
  // The city keeps results local ("BLUE RIBBON New York" -> the restaurants, not a gauge company).
  const json = await youSearch([normalizeMerchant(raw), city].filter(Boolean).join(" "), apiKey);
  // Handle both the v1 shape ({results:{web:[]}}) and the legacy shape ({hits:[]})
  const hits: any[] = json?.results?.web ?? json?.hits ?? [];
  if (!hits.length) return null;
  const text = hits
    .map((h) => [h.title, h.description, ...(h.snippets ?? [])].filter(Boolean).join(" "))
    .join(" ");
  const category = classifyText(text);
  const name = nameFromTitle(String(hits[0].title ?? ""));
  return { name: name || titleCase(normalizeMerchant(raw)), category, source: "youcom" };
}

// One You.com search per merchant+city per process (seeding scores hundreds of charges).
const youCache = new Map<string, Promise<MerchantInfo | null>>();

/**
 * `city` (where the charge happened) is only used to make the You.com search local.
 * `feedCategory` is a category the card feed already supplied (agent-a's transactions have one);
 * it's trusted like a keyword match, so You.com is only asked about merchants nobody recognizes.
 */
export async function lookupMerchant(raw: string, city?: string, feedCategory?: Category): Promise<MerchantInfo> {
  const known = keywordLookup(raw);
  if (known) return known;
  if (feedCategory) return { name: titleCase(normalizeMerchant(raw)) || raw, category: feedCategory, source: "keyword" };

  const key = process.env.YDC_API_KEY || process.env.YOU_API_KEY; // YOU_API_KEY = old name
  if (key) {
    const cacheKey = `${normalizeMerchant(raw)}|${city ?? ""}`;
    if (!youCache.has(cacheKey)) {
      youCache.set(
        cacheKey,
        youLookup(raw, key, city).catch((err) => {
          console.warn(`[merchant] You.com lookup failed for "${raw}":`, (err as Error).message);
          youCache.delete(cacheKey); // retry next time
          return null;
        }),
      );
    }
    const found = await youCache.get(cacheKey)!;
    if (found) return found;
  }
  return { name: titleCase(normalizeMerchant(raw)), category: "other", source: "fallback" };
}
