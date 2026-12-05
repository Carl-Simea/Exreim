const EARTH_KM = 6371;
export const KM_PER_MI = 1.609344;

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(a));
}

export function formatMiles(km: number): string {
  const mi = km / KM_PER_MI;
  if (mi < 0.1) return "under 0.1 mi";
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

export function normalizeMerchant(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(inc|llc|ltd|co|corp|store|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function merchantsMatch(a: string, b: string): boolean {
  const x = normalizeMerchant(a);
  const y = normalizeMerchant(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // prefix match on whole words, so "delta" ~ "delta air lines" but "bar" !~ "barnes"
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return long === short || long.startsWith(short + " ") || long.includes(" " + short + " ") || long.endsWith(" " + short);
}

// local hour + weekday (0=Sun) for a timestamp in a given tz
export function localTime(iso: string, timeZone = "UTC"): { hour: number; minute: number; day: number } {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
  return { hour, minute, day };
}

export function formatClock(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(iso));
}

// small table for naming inferred trips. no geocoding API needed.
const CITIES: [string, number, number][] = [
  ["San Francisco", 37.7749, -122.4194],
  ["Oakland", 37.8044, -122.2712],
  ["San Jose", 37.3382, -121.8863],
  ["Los Angeles", 34.0522, -118.2437],
  ["San Diego", 32.7157, -117.1611],
  ["Seattle", 47.6062, -122.3321],
  ["Portland", 45.5152, -122.6784],
  ["Las Vegas", 36.1699, -115.1398],
  ["Phoenix", 33.4484, -112.074],
  ["Denver", 39.7392, -104.9903],
  ["Austin", 30.2672, -97.7431],
  ["Dallas", 32.7767, -96.797],
  ["Houston", 29.7604, -95.3698],
  ["Chicago", 41.8781, -87.6298],
  ["Minneapolis", 44.9778, -93.265],
  ["Atlanta", 33.749, -84.388],
  ["Miami", 25.7617, -80.1918],
  ["Nashville", 36.1627, -86.7816],
  ["New Orleans", 29.9511, -90.0715],
  ["Washington DC", 38.9072, -77.0369],
  ["Philadelphia", 39.9526, -75.1652],
  ["New York", 40.7128, -74.006],
  ["Boston", 42.3601, -71.0589],
  ["Toronto", 43.6532, -79.3832],
  ["Vancouver", 49.2827, -123.1207],
  ["Mexico City", 19.4326, -99.1332],
  ["Honolulu", 21.3069, -157.8583],
  ["Cancun", 21.1619, -86.8515],
  ["London", 51.5074, -0.1278],
  ["Paris", 48.8566, 2.3522],
  ["Berlin", 52.52, 13.405],
  ["Tokyo", 35.6762, 139.6503],
  ["Singapore", 1.3521, 103.8198],
];

export function nearestCity(lat: number, lng: number): string | undefined {
  let best: string | undefined;
  let bestKm = 80;
  for (const [name, la, ln] of CITIES) {
    const km = distanceKm(lat, lng, la, ln);
    if (km < bestKm) {
      bestKm = km;
      best = name;
    }
  }
  return best;
}
