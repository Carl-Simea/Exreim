// Turns raw card descriptors ("SQ *JOES COFFEE 4421", "TST* BLUE BOTTLE COFFE") into
// a real merchant name + canonical category.
// Order: lookup table -> mongo cache -> You.com search (YOU_API_KEY) -> card category -> cleaned raw.

import { normalizeMerchant } from "./geo";
import { getScoringDb } from "./mongo";
import type { MerchantInfo } from "./types";

// How work-like each canonical category is (0..1). This is the merchant-type signal.
export const CATEGORY_WORK_SCORE: Record<string, number> = {
  airline: 1,
  hotel: 0.9,
  "car rental": 0.9,
  rideshare: 0.6,
  taxi: 0.6,
  rail: 0.7,
  transit: 0.4,
  parking: 0.5,
  travel: 0.8,
  software: 0.9,
  "office supplies": 0.9,
  shipping: 0.8,
  coworking: 1,
  services: 0.7,
  telecom: 0.6,
  conference: 1,
  restaurant: 0.5,
  coffee: 0.4,
  "fast food": 0.3,
  "food delivery": 0.3,
  bars: 0.2,
  gas: 0.3,
  marketplace: 0.3,
  events: 0.4,
  digital: 0.2,
  retail: 0.2,
  entertainment: 0.1,
  groceries: 0,
  streaming: 0,
  gaming: 0,
  fitness: 0,
  clothing: 0,
  pharmacy: 0,
  beauty: 0,
  alcohol: 0,
  unknown: 0.3,
};

export function categoryWorkScore(category: string): number {
  return CATEGORY_WORK_SCORE[category] ?? CATEGORY_WORK_SCORE.unknown;
}

// [pattern on raw uppercased descriptor, merchant name, category]
const TABLE: [RegExp, string, string][] = [
  // airlines
  [/\bDELTA\b/, "Delta Air Lines", "airline"],
  [/\bUNITED( AIR| \d|AIRLINES|$)/, "United Airlines", "airline"],
  [/\bAMERICAN AIR|\bAA \d{6}/, "American Airlines", "airline"],
  [/\bSOUTHWES|\bSWA\b/, "Southwest Airlines", "airline"],
  [/\bJETBLUE/, "JetBlue", "airline"],
  [/\bALASKA AIR/, "Alaska Airlines", "airline"],
  [/\bFRONTIER AIR/, "Frontier Airlines", "airline"],
  [/\bSPIRIT AIR/, "Spirit Airlines", "airline"],
  [/\bAIR CANADA/, "Air Canada", "airline"],
  // hotels
  [/\bMARRIOTT|\bCOURTYARD\b|\bRESIDENCE INN/, "Marriott", "hotel"],
  [/\bHILTON|\bHAMPTON INN|\bDOUBLETREE|\bEMBASSY SUITES/, "Hilton", "hotel"],
  [/\bHYATT/, "Hyatt", "hotel"],
  [/\bWESTIN|\bSHERATON|\bW HOTEL|\bST\.? REGIS/, "Marriott", "hotel"],
  [/\bHOLIDAY INN|\bIHG\b|\bKIMPTON|\bINTERCONTINENTAL/, "IHG Hotels", "hotel"],
  [/\bHOXTON/, "The Hoxton", "hotel"],
  [/\bACE HOTEL/, "Ace Hotel", "hotel"],
  [/\bFOUR SEASONS/, "Four Seasons", "hotel"],
  [/\bBEST WESTERN/, "Best Western", "hotel"],
  [/\bAIRBNB/, "Airbnb", "hotel"],
  [/\bHOTEL\b|\bINN\b|\bSUITES\b|\bRESORT\b/, "", "hotel"],
  // ground
  [/\bUBER\s*\*?\s*EATS|\bUBEREATS/, "Uber Eats", "food delivery"],
  [/\bUBER\b/, "Uber", "rideshare"],
  [/\bLYFT\b/, "Lyft", "rideshare"],
  [/\bCURB\b|\bYELLOW CAB|\bTAXI\b/, "Taxi", "taxi"],
  [/\bHERTZ/, "Hertz", "car rental"],
  [/\bAVIS\b/, "Avis", "car rental"],
  [/\bENTERPRISE RENT|\bNATIONAL CAR|\bBUDGET RENT/, "Car rental", "car rental"],
  [/\bAMTRAK/, "Amtrak", "rail"],
  [/\bCALTRAIN|\bBART\b|\bCLIPPER|\bMTA\b|\bOMNY|\bMETROCARD/, "Public transit", "transit"],
  [/\bSPOTHERO|\bPARKING|\bLAZ PARK|\bIMPARK/, "Parking", "parking"],
  [/\bFASTRAK|\bE-?ZPASS/, "Tolls", "parking"],
  // food delivery
  [/\bDOORDASH|\bDD \*/, "DoorDash", "food delivery"],
  [/\bGRUBHUB|\bSEAMLESS/, "Grubhub", "food delivery"],
  [/\bCAVIAR\b/, "Caviar", "food delivery"],
  [/\bINSTACART/, "Instacart", "groceries"],
  // coffee
  [/\bSTARBUCKS/, "Starbucks", "coffee"],
  [/\bBLUE BOTTLE/, "Blue Bottle Coffee", "coffee"],
  [/\bPEETS?\b|\bPEET'S/, "Peet's Coffee", "coffee"],
  [/\bPHILZ/, "Philz Coffee", "coffee"],
  [/\bRITUAL COFFEE/, "Ritual Coffee", "coffee"],
  [/\bSIGHTGLASS/, "Sightglass Coffee", "coffee"],
  [/\bDUNKIN/, "Dunkin'", "coffee"],
  [/\bJOES? COFFEE|\bJOE COFFEE/, "Joe Coffee", "coffee"],
  [/\bINTELLIGENTSIA/, "Intelligentsia", "coffee"],
  [/\bSTUMPTOWN/, "Stumptown Coffee", "coffee"],
  [/\bLA COLOMBE/, "La Colombe", "coffee"],
  [/\bCOFFEE\b|\bCAFE\b|\bESPRESSO/, "", "coffee"],
  // fast food / quick service
  [/\bMCDONALD/, "McDonald's", "fast food"],
  [/\bCHIPOTLE/, "Chipotle", "fast food"],
  [/\bSWEETGREEN/, "Sweetgreen", "fast food"],
  [/\bSUBWAY\b/, "Subway", "fast food"],
  [/\bCHICK-?FIL-?A/, "Chick-fil-A", "fast food"],
  [/\bSHAKE SHACK/, "Shake Shack", "fast food"],
  [/\bIN-?N-?OUT/, "In-N-Out", "fast food"],
  [/\bTACO BELL/, "Taco Bell", "fast food"],
  [/\bPANERA/, "Panera Bread", "fast food"],
  [/\bPRET A MANGER|\bPRET\b/, "Pret A Manger", "fast food"],
  // groceries / pharmacy
  [/\bSAFEWAY/, "Safeway", "groceries"],
  [/\bWHOLEFDS|\bWHOLE FOODS/, "Whole Foods Market", "groceries"],
  [/\bTRADER JOE/, "Trader Joe's", "groceries"],
  [/\bKROGER|\bRALPHS|\bGELSON|\bH-E-B|\bHEB\b|\bWEGMANS|\bPUBLIX|\bMORTON WILLIAMS|\bGRISTEDES|\bFAIRWAY MKT/, "", "groceries"],
  [/\bCOSTCO GAS/, "Costco Gas", "gas"],
  [/\bCOSTCO/, "Costco", "groceries"],
  [/\bWALGREENS|\bCVS\b|\bDUANE READE|\bRITE AID/, "", "pharmacy"],
  [/\bTARGET\b/, "Target", "retail"],
  [/\bWALMART|\bWAL-MART/, "Walmart", "retail"],
  // software / work tools
  [/\bGITHUB/, "GitHub", "software"],
  [/\bAWS\b|\bAMAZON WEB SERVICES/, "Amazon Web Services", "software"],
  [/\bGOOGLE \*?CLOUD|\bGCP\b|\bGOOGLE \*?GSUITE|\bGOOGLE \*?WORKSPACE/, "Google Workspace", "software"],
  [/\bZOOM\.?US|\bZOOM VIDEO/, "Zoom", "software"],
  [/\bSLACK/, "Slack", "software"],
  [/\bNOTION/, "Notion", "software"],
  [/\bFIGMA/, "Figma", "software"],
  [/\bATLASSIAN|\bJIRA/, "Atlassian", "software"],
  [/\bLINEAR\b/, "Linear", "software"],
  [/\bOPENAI|\bCHATGPT/, "OpenAI", "software"],
  [/\bANTHROPIC|\bCLAUDE\.AI/, "Anthropic", "software"],
  [/\bVERCEL/, "Vercel", "software"],
  [/\bHEROKU/, "Heroku", "software"],
  [/\bDIGITALOCEAN/, "DigitalOcean", "software"],
  [/\bDROPBOX/, "Dropbox", "software"],
  [/\bADOBE/, "Adobe", "software"],
  [/\bMICROSOFT|\bMSFT/, "Microsoft", "software"],
  [/\bDOCUSIGN/, "DocuSign", "software"],
  [/\bCALENDLY/, "Calendly", "software"],
  [/\bLOOM\b/, "Loom", "software"],
  [/\b1PASSWORD/, "1Password", "software"],
  [/\bCANVA/, "Canva", "software"],
  [/\bDATADOG/, "Datadog", "software"],
  [/\bMONGODB/, "MongoDB", "software"],
  [/\bWEWORK/, "WeWork", "coworking"],
  [/\bSTAPLES|\bOFFICE DEPOT|\bOFFICEMAX/, "", "office supplies"],
  [/\bFEDEX|\bUPS\b|\bUSPS|\bDHL\b/, "", "shipping"],
  [/\bT-?MOBILE|\bVERIZON|\bAT&T|\bATT\b|\bCOMCAST|\bXFINITY/, "", "telecom"],
  [/\bEVENTBRITE/, "Eventbrite", "events"],
  // personal-ish
  [/\bNETFLIX/, "Netflix", "streaming"],
  [/\bSPOTIFY/, "Spotify", "streaming"],
  [/\bHULU/, "Hulu", "streaming"],
  [/\bDISNEY ?PLUS|\bDISNEY\+/, "Disney+", "streaming"],
  [/\bHBO ?MAX|\bMAX\.COM/, "Max", "streaming"],
  [/\bYOUTUBE ?PREMIUM|\bGOOGLE \*YOUTUBE/, "YouTube Premium", "streaming"],
  [/\bAUDIBLE/, "Audible", "streaming"],
  [/\bAPPLE\.COM\/BILL|\bAPL\*\s*ITUNES|\bITUNES/, "Apple", "digital"],
  [/\bSTEAM(GAMES|POWERED)?\b|\bPLAYSTATION|\bXBOX|\bNINTENDO/, "", "gaming"],
  [/\bCHEVRON|\bSHELL\b|\bEXXON|\bMOBIL\b|\bARCO\b|\bVALERO|\bBP#|\b76 \d|\bSUNOCO/, "", "gas"],
  [/\bEQUINOX|\bPLANET FITNESS|\bSOULCYCLE|\bCLASSPASS|\bPELOTON|\b24 HOUR FIT|\bBARRYS|\bORANGETHEORY/, "", "fitness"],
  [/\bNIKE|\bUNIQLO|\bZARA\b|\bGAP\b|\bNORDSTROM|\bLULULEMON|\bH&M|\bOLD NAVY|\bMACY/, "", "clothing"],
  [/\bAMC\b|\bTICKETMASTER|\bSTUBHUB|\bREGAL CINEMA|\bFANDANGO/, "", "entertainment"],
  [/\bSEPHORA|\bULTA\b|\bSALON\b|\bSPA\b|\bNAILS?\b|\bMASSAGE/, "", "beauty"],
  [/\bBEVMO|\bTOTAL WINE|\bLIQUOR|\bWINE SHOP/, "", "alcohol"],
  [/\bAMZN|\bAMAZON/, "Amazon", "marketplace"],
  [/\bEBAY|\bETSY/, "", "retail"],
  [/\bBAR\b|\bTAVERN|\bPUB\b|\bBREWERY|\bSALOON/, "", "bars"],
  [/\bRESTAURANT|\bGRILL\b|\bBISTRO|\bTRATTORIA|\bOSTERIA|\bSUSHI|\bTAQUERIA|\bPIZZ|\bKITCHEN\b|\bSTEAKHOUSE|\bDUMPLING|\bRAMEN|\bNOODLE|\bBBQ\b|\bDINER\b|\bESTIATORIO|\bBRASSERIE|\bCANTINA/, "", "restaurant"],
];

// card-network categories -> canonical
const CARD_CATEGORIES: [RegExp, string][] = [
  [/airline|air travel|air carrier/, "airline"],
  [/lodging|hotel|motel/, "hotel"],
  [/car rental/, "car rental"],
  [/ground transport|taxi|limousine|rideshare/, "rideshare"],
  [/commuter|transit|rail/, "transit"],
  [/parking|toll/, "parking"],
  [/travel agen/, "travel"],
  [/fast food/, "fast food"],
  [/restaurant|eating|dining/, "restaurant"],
  [/bar|tavern|drinking/, "bars"],
  [/grocery|supermarket/, "groceries"],
  [/software|computer|data processing|cloud/, "software"],
  [/office supp|stationery/, "office supplies"],
  [/shipping|courier/, "shipping"],
  [/professional serv|business serv|consulting|advertising/, "services"],
  [/telecom|cable|phone/, "telecom"],
  [/gas|fuel|service station/, "gas"],
  [/digital goods|digital/, "digital"],
  [/streaming/, "streaming"],
  [/game/, "gaming"],
  [/drug|pharmac/, "pharmacy"],
  [/clothing|apparel/, "clothing"],
  [/fitness|health club|recreation/, "fitness"],
  [/beauty|barber|spa\b/, "beauty"],
  [/entertainment|movie|theater|theatre/, "entertainment"],
  [/liquor|package stores/, "alcohol"],
  [/merchandise|department|retail|misc/, "retail"],
];

export function cardCategory(card: string | undefined): string | null {
  if (!card) return null;
  const c = card.toLowerCase();
  for (const [re, cat] of CARD_CATEGORIES) if (re.test(c)) return cat;
  return null;
}

const PROCESSOR_PREFIX = /^(SQ|TST|SP|PP|PAYPAL|DD|GGL|GOOGLE|APL|IC|CKE|PY|BT|FSP|EB|IN|SPO|WPY|ZTL|POS|PAR|LS|SQU|SQC|TOAST|CLOVER)\s*\*\s*/i;

const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";

// "SQ *JOES COFFEE 4421" -> "Joes Coffee"
export function cleanDescriptor(raw: string): string {
  let s = raw.trim();
  s = s.replace(PROCESSOR_PREFIX, "");
  s = s.replace(/\*.*$/, (m) => (/^\*\s*[A-Z][A-Z ]{3,}$/i.test(m) ? " " + m.slice(1) : "")); // keep "DOORDASH *CHIPOTLE"-style tails
  s = s.replace(/https?:\/\/\S+/gi, "");
  s = s.replace(/\.(COM|NET|IO|AI|CO)\b.*$/i, "");
  s = s.replace(/#\s*\d+/g, " ");
  s = s.replace(/\b\d{3}[- ]?\d{3}[- ]?\d{4}\b/g, " "); // phone numbers
  s = s.replace(/\b[A-Z]*\d{3,}[A-Z0-9]*\b/gi, " "); // store ids / ticket numbers
  s = s.replace(new RegExp(`\\s+(${US_STATES})$`, "i"), "");
  s = s.replace(/[^A-Za-z0-9&' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return raw.trim();
  return s
    .toLowerCase()
    .split(" ")
    .map((w) => (w.length <= 2 && w !== "of" && w !== "la" ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

function tableLookup(raw: string): { name: string; category: string } | null {
  const up = raw.toUpperCase();
  for (const [re, name, category] of TABLE) {
    if (re.test(up)) return { name: name || cleanDescriptor(raw), category };
  }
  return null;
}

/** Sync: table, then card category, then cleaned raw. Used by scoreTransaction. */
export function resolveMerchantSync(raw: string, card?: string): MerchantInfo {
  const hit = tableLookup(raw);
  if (hit) return { raw, ...hit, source: "table" };
  const cat = cardCategory(card);
  return { raw, name: cleanDescriptor(raw), category: cat ?? "unknown", source: cat ? "card" : "raw" };
}

// ---------- async: search fallback + cache ----------

const memCache = new Map<string, MerchantInfo>();

const SEARCH_KEYWORDS: [string, RegExp][] = [
  ["restaurant", /\b(restaurant|dining|menu|dinner|lunch|cuisine|bistro|eatery|reservations?)\b/g],
  ["coffee", /\b(coffee|cafe|espresso|latte|roaster)\b/g],
  ["fast food", /\b(fast food|drive-thru|quick service|burgers?)\b/g],
  ["bars", /\b(bar|cocktails?|pub|brewery|taproom)\b/g],
  ["hotel", /\b(hotel|rooms|suites|lodging|check-in)\b/g],
  ["groceries", /\b(grocery|supermarket|produce|market)\b/g],
  ["software", /\b(software|saas|platform|api|developers?|cloud)\b/g],
  ["retail", /\b(shop|store|boutique|gifts?|souvenirs?)\b/g],
  ["clothing", /\b(clothing|apparel|fashion)\b/g],
  ["beauty", /\b(spa|salon|massage|nails|skincare)\b/g],
  ["fitness", /\b(gym|fitness|yoga|pilates|workout)\b/g],
  ["entertainment", /\b(theater|cinema|tickets|concerts?|museum)\b/g],
  ["office supplies", /\b(office supplies|printing|stationery)\b/g],
  ["rideshare", /\b(ride|taxi|car service)\b/g],
];

export function categorizeText(text: string): string | null {
  const t = text.toLowerCase();
  let best: string | null = null;
  let bestN = 0;
  for (const [cat, re] of SEARCH_KEYWORDS) {
    const n = t.match(re)?.length ?? 0;
    if (n > bestN) {
      bestN = n;
      best = cat;
    }
  }
  return bestN >= 2 ? best : null;
}

export type SearchHit = { title: string; description: string; url?: string };
export type SearchFn = (query: string) => Promise<SearchHit[]>;

const YOU_URL = process.env.YOU_API_URL || "https://ydc-index.io/v1/search";

// You.com web search. Handles both the v1 ({results:{web:[...]}}) and legacy ({hits:[...]}) shapes.
export async function youSearch(query: string): Promise<SearchHit[]> {
  const key = process.env.YOU_API_KEY;
  if (!key) throw new Error("YOU_API_KEY not set");
  const url = `${YOU_URL}?query=${encodeURIComponent(query)}&count=5`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(url, { headers: { "X-API-Key": key }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`you.com ${res.status}`);
    const json = (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const items: any[] = json?.results?.web ?? json?.hits ?? json?.results ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
    return items.map((h) => ({
      title: String(h.title ?? ""),
      description: [h.description, ...(h.snippets ?? [])].filter(Boolean).join(" "),
      url: h.url,
    }));
  } finally {
    clearTimeout(t);
  }
}

function nameFromHits(cleaned: string, hits: SearchHit[]): string {
  const first = cleaned.split(" ")[0]?.toLowerCase();
  for (const h of hits) {
    const head = h.title.split(/ [-|·–] |: /)[0].trim();
    if (head && first && head.toLowerCase().includes(first) && head.length <= 48) return head;
  }
  return cleaned;
}

/**
 * Full resolver: table -> cache (memory, then mongo `merchant_cache`) -> You.com search -> card category.
 * Never throws; worst case returns the cleaned descriptor.
 */
export async function resolveMerchant(
  raw: string,
  card?: string,
  opts: { search?: SearchFn; useDb?: boolean } = {}
): Promise<MerchantInfo> {
  const hit = tableLookup(raw);
  if (hit) return { raw, ...hit, source: "table" };

  const cleaned = cleanDescriptor(raw);
  const key = normalizeMerchant(cleaned);
  const cached = memCache.get(key);
  if (cached) return { ...cached, raw, source: "cache" };

  const db = opts.useDb === false ? null : await getScoringDb();
  if (db) {
    try {
      const doc = await db.collection("merchant_cache").findOne({ key });
      if (doc) {
        const info: MerchantInfo = { raw, name: doc.name, category: doc.category, source: "cache" };
        memCache.set(key, info);
        return info;
      }
    } catch {
      /* ignore cache errors */
    }
  }

  const fallbackCat = cardCategory(card);
  let info: MerchantInfo = { raw, name: cleaned, category: fallbackCat ?? "unknown", source: fallbackCat ? "card" : "raw" };

  const search = opts.search ?? (process.env.YOU_API_KEY ? youSearch : undefined);
  if (search) {
    try {
      const hits = await search(`${cleaned} ${card ?? ""}`.trim());
      if (hits.length) {
        const text = hits.map((h) => `${h.title} ${h.description}`).join(" ");
        const cat = categorizeText(text);
        info = {
          raw,
          name: nameFromHits(cleaned, hits),
          // trust the search category unless the card category is specific and the search came back vague
          category: cat ?? fallbackCat ?? "unknown",
          source: "search",
        };
      }
    } catch (err) {
      console.warn("[scoring] merchant search failed:", (err as Error).message);
    }
  }

  memCache.set(key, info);
  if (db && info.source === "search") {
    db.collection("merchant_cache")
      .updateOne({ key }, { $set: { key, name: info.name, category: info.category, updatedAt: new Date().toISOString() } }, { upsert: true })
      .catch(() => {});
  }
  return info;
}

export function _clearMerchantCache() {
  memCache.clear();
}
