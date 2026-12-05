import type { CityKey } from "./types";

/**
 * GSA-style per diem table. Hardcoded and approximate (modelled on GSA FY rates,
 * not pulled live). lodging = max per night, meals = M&IE per full day.
 */
export const PER_DIEM: Record<CityKey, { label: string; lat: number; lng: number; lodging: number; meals: number; aliases: string[] }> = {
  nyc: { label: "New York City", lat: 40.7549, lng: -73.984, lodging: 286, meals: 92, aliases: ["nyc", "new york", "manhattan", "brooklyn"] },
  chicago: { label: "Chicago", lat: 41.8789, lng: -87.6359, lodging: 237, meals: 92, aliases: ["chicago", "chi"] },
  sf: { label: "San Francisco", lat: 37.7897, lng: -122.3942, lodging: 311, meals: 92, aliases: ["sf", "san francisco", "bay area"] },
  la: { label: "Los Angeles", lat: 34.0522, lng: -118.2437, lodging: 191, meals: 86, aliases: ["la", "los angeles"] },
};

/** First/last day of travel get 75% of the meals rate (GSA rule). */
export const PARTIAL_DAY_RATE = 0.75;

const RADIUS_KM = 60; // covers the airports (ORD is ~25km from the Loop, LGA ~12km from Midtown)

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Nearest per-diem city within ~60km, else null. */
export function cityAt(lat?: number, lng?: number): CityKey | null {
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return null;
  let best: CityKey | null = null;
  let bestKm = RADIUS_KM;
  for (const [key, c] of Object.entries(PER_DIEM) as [CityKey, (typeof PER_DIEM)[CityKey]][]) {
    const d = km({ lat, lng }, c);
    if (d < bestKm) {
      best = key;
      bestKm = d;
    }
  }
  return best;
}

/** "New York, NY" / "Chicago" -> city key. */
export function cityFromName(name?: string | null): CityKey | null {
  if (!name) return null;
  const n = name.toLowerCase();
  for (const [key, c] of Object.entries(PER_DIEM) as [CityKey, (typeof PER_DIEM)[CityKey]][]) {
    if (c.aliases.some((a) => new RegExp(`(^|[^a-z])${a}([^a-z]|$)`).test(n))) return key;
  }
  return null;
}
