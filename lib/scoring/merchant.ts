// Turns raw card descriptors ("SQ *JOES COFFEE 4421", "TST* BLUE BOTTLE COFFE") into
// a real merchant name + canonical category.
// Order: lookup table -> mongo cache -> You.com search (YOU_API_KEY) -> card category -> cleaned raw.

import { normalizeMerchant } from "./geo";
import { findSimilarMerchant, getDb, type MerchantDoc } from "../sponsors/mongodb";
import { youConfigured, youSearch, youSearchUrl, type SearchHit } from "../sponsors/youcom";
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
  gifts: 0.1,
  convenience: 0.1,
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
  // the demo's fictional stores
  [/\bCORNER PHARMACY/, "Corner Pharmacy", "pharmacy"],
  [/\bPAPERLINE/, "Paperline Office Supply", "office supplies"],
  [/\bBAYSIDE GRILL/, "Bayside Grill", "restaurant"],
  [/\bNIGHT OWL BAR/, "Night Owl Bar", "bar"],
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
  // before the hotel rows: "DIG INN" is a salad chain, not an inn
  [/\bDIG INN\b|\bDIG\b \d/, "Dig", "fast food"],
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
  [/\bCONF(ERENCE)?\b|\bSUMMIT\b|\bDEVOPSDAYS|\bEXPO\b|\bREGISTRATION|\bRE:INVENT|\bDREAMFORCE/, "", "conference"],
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
  [/\bPOPCORN|\bCANDY|\bCHOCOLAT|\bCONFECTION|\bFUDGE|\bSWEETS\b|\bGIFT SHOP|\bSOUVENIR|\bDUTY FREE|\bDESIGN STORE|\bMUSEUM STORE|\bMOMA STORE/, "", "gifts"],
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
  [/digital goods|digital|subscription/, "digital"],
  [/convenience/, "convenience"],
  [/candy|confection|gift|souvenir|novelty|duty free/, "gifts"],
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
  // "office_supplies" / "Office-Supplies" -> "office supplies" (agent A's seed uses snake_case)
  const c = card.toLowerCase().replace(/[_-]+/g, " ").trim();
  if (c in CATEGORY_WORK_SCORE && c !== "unknown") return c;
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

// named rows of the table, used as the in-memory vector index when Atlas isn't configured
export const KNOWN_MERCHANTS: MerchantDoc[] = (() => {
  const seen = new Set<string>();
  const out: MerchantDoc[] = [];
  for (const [, name, category] of TABLE) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, category });
  }
  return out;
})();

// named rows = a known merchant; unnamed rows (/COFFEE/, /DUMPLING/) only tell us the category
function tableLookup(raw: string): { name: string; category: string; known: boolean } | null {
  const up = raw.toUpperCase();
  for (const [re, name, category] of TABLE) {
    if (re.test(up)) return { name: name || cleanDescriptor(raw), category, known: Boolean(name) };
  }
  return null;
}

/** Sync: table, then card category, then cleaned raw. Used by scoreTransaction. */
export function resolveMerchantSync(raw: string, card?: string): MerchantInfo {
  const hit = tableLookup(raw);
  if (hit) return { raw, name: hit.name, category: hit.category, source: hit.known ? "table" : "keyword" };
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

export type { SearchHit };
export type SearchFn = (query: string) => Promise<SearchHit[]>;

function nameFromHits(cleaned: string, hits: SearchHit[]): string {
  const first = cleaned.split(" ")[0]?.toLowerCase();
  for (const h of hits) {
    const head = h.title.split(/ [-|·–] |: /)[0].trim();
    if (head && first && head.toLowerCase().includes(first) && head.length <= 48) return head;
  }
  return cleaned;
}

type CacheDoc = {
  key: string;
  name: string;
  category: string;
  source: MerchantInfo["source"];
  evidence?: MerchantInfo["evidence"];
  similarity?: number;
  updatedAt: string;
};

/**
 * Full resolver, never throws:
 * table -> cache (memory, then Mongo `merchant_cache`) -> Atlas vector match on known merchants
 * -> You.com search -> card category -> cleaned descriptor.
 */
export async function resolveMerchant(
  raw: string,
  card?: string,
  opts: { search?: SearchFn; useDb?: boolean } = {}
): Promise<MerchantInfo> {
  const hit = tableLookup(raw);
  if (hit?.known) return { raw, name: hit.name, category: hit.category, source: "table" };

  const cleaned = cleanDescriptor(raw);
  const key = normalizeMerchant(cleaned);
  const cached = memCache.get(key);
  if (cached) return { ...cached, raw };

  const db = opts.useDb === false ? null : await getDb();
  if (db) {
    try {
      const doc = await db.collection<CacheDoc>("merchant_cache").findOne({ key });
      if (doc) {
        const info: MerchantInfo = { raw, name: doc.name, category: doc.category, source: "cache", evidence: doc.evidence, similarity: doc.similarity };
        memCache.set(key, info);
        return info;
      }
    } catch {
      /* cache miss on error */
    }
  }

  // keyword category beats the card network's (TST* ... COFFEE is a cafe even if the card says "Restaurants")
  const fallbackCat = hit?.category ?? cardCategory(card);
  let info: MerchantInfo = {
    raw,
    name: cleaned,
    category: fallbackCat ?? "unknown",
    source: hit ? "keyword" : fallbackCat ? "card" : "raw",
  };

  const similar = await findSimilarMerchant(raw, KNOWN_MERCHANTS, undefined, { useDb: opts.useDb !== false }).catch(() => null);
  if (similar) {
    info = { raw, name: similar.name, category: similar.category, source: "vector", similarity: similar.similarity, mock: similar.source !== "atlas" };
  } else {
    // youSearch returns mock hits when YOU_API_KEY is missing; the card says so
    const search = opts.search ?? ((q: string) => youSearch(q));
    const query = `${cleaned} ${card ?? ""}`.trim();
    try {
      const hits = await search(query);
      if (hits.length) {
        const cat = categorizeText(hits.map((h) => `${h.title} ${h.description}`).join(" "));
        const top = hits[0];
        info = {
          raw,
          name: nameFromHits(cleaned, hits),
          category: cat ?? fallbackCat ?? "unknown",
          source: "search",
          evidence: { title: top.title, url: top.url ?? youSearchUrl(query), snippet: top.description.slice(0, 180) },
          mock: !opts.search && !youConfigured(),
        };
      }
    } catch (err) {
      console.warn("[scoring] merchant search failed:", (err as Error).message);
    }
  }

  memCache.set(key, info);
  if (db && !info.mock && (info.source === "search" || info.source === "vector")) {
    void db
      .collection<CacheDoc>("merchant_cache")
      .updateOne({ key }, { $set: { key, name: info.name, category: info.category, source: info.source, evidence: info.evidence, similarity: info.similarity, updatedAt: new Date().toISOString() } }, { upsert: true })
      .catch(() => undefined);
  }
  return info;
}

export function _clearMerchantCache() {
  memCache.clear();
}
