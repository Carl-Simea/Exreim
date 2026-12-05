// Data for the dashboard's sponsor-backed cards. Pure functions: the UI components in ./ui render them.
import { distanceKm, formatMiles } from "./geo";
import type { MerchantInfo, Office, Transaction } from "./types";

export type PoweredBy = { sponsor: "You.com" | "MongoDB" | "Cognee" | "Google Gemini"; label: string; live: boolean };

export type MerchantSourceCard = {
  raw: string; // "SQ *JOES COFFEE 4421"
  name: string; // "Joe Coffee"
  category: string; // "café"
  distance?: string; // "0.2 mi from office"
  summary: string; // "SQ *JOES COFFEE 4421 → Joe Coffee, café, 0.2 mi from office"
  link?: string;
  snippet?: string;
  how: string; // "Identified by You.com search" | "Matched a known merchant (92% similar)" | ...
  poweredBy?: PoweredBy;
};

const CATEGORY_LABEL: Record<string, string> = {
  coffee: "café",
  restaurant: "restaurant",
  "fast food": "quick bite",
  "food delivery": "food delivery",
  bars: "bar",
  hotel: "hotel",
  airline: "airline",
  rideshare: "rideshare",
  groceries: "grocery store",
  software: "software",
  "office supplies": "office supplies",
  conference: "conference",
  retail: "shop",
  beauty: "spa & salon",
};

export function merchantSourceCard(tx: Transaction, m: MerchantInfo, office?: Pick<Office, "lat" | "lng">): MerchantSourceCard {
  const category = CATEGORY_LABEL[m.category] ?? m.category;
  let distance: string | undefined;
  if (office) {
    const km = distanceKm(tx.lat, tx.lng, office.lat, office.lng);
    distance = km < 80 ? `${formatMiles(km)} from office` : undefined;
  }
  const summary = `${m.raw} → ${m.name}${category !== "unknown" ? `, ${category}` : ""}${distance ? `, ${distance}` : ""}`;

  let how: string;
  let poweredBy: PoweredBy | undefined;
  switch (m.source) {
    case "search":
      how = m.mock ? "Identified by web search (demo data, no You.com key)" : "Identified by You.com web search";
      poweredBy = { sponsor: "You.com", label: "Powered by You.com", live: !m.mock };
      break;
    case "vector":
      how = `Matched a known merchant (${Math.round((m.similarity ?? 0) * 100)}% similar)`;
      poweredBy = { sponsor: "MongoDB", label: "Powered by MongoDB Atlas Vector Search", live: !m.mock };
      break;
    case "cache":
      how = m.evidence ? "Identified by You.com earlier, cached in MongoDB" : "Cached in MongoDB";
      poweredBy = m.evidence ? { sponsor: "You.com", label: "Powered by You.com", live: true } : { sponsor: "MongoDB", label: "Powered by MongoDB", live: true };
      break;
    case "table":
      how = "Known merchant";
      break;
    case "keyword":
      how = "Category from the descriptor";
      break;
    case "card":
      how = "Category from the card network";
      break;
    default:
      how = "Unrecognized merchant";
  }
  return { raw: m.raw, name: m.name, category, distance, summary, link: m.evidence?.url, snippet: m.evidence?.snippet, how, poweredBy };
}
