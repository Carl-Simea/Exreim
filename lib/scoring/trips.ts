// Infers work trips from calendar events + flight/hotel charges.
// A trip = a cluster of "away" evidence (>80km from the office) close in space and time.
// confirmed = at least one calendar event out there; flight+hotel alone could be a vacation.

import { distanceKm, formatDay, nearestCity } from "./geo";
import { resolveMerchantSync } from "./merchant";
import type { CalendarEvent, ScoringContext, Transaction, Trip } from "./types";

const DAY = 24 * 60 * 60 * 1000;
export const AWAY_KM = 80; // further than this from the office counts as away
const CLUSTER_KM = 120;
const CLUSTER_GAP_DAYS = 3;
const TRAVEL_TITLE = /\b(flight|fly|trip|travel|offsite|conference|summit|onsite|visit)\b/i;

type Anchor = { t: number; lat: number; lng: number; kind: "event" | "hotel" | "charge"; label: string; city?: string };
type Cluster = { anchors: Anchor[]; lat: number; lng: number; start: number; end: number };

function eventAnchor(ev: CalendarEvent, office: ScoringContext["office"]): Anchor | null {
  if (ev.lat == null || ev.lng == null) return null;
  if (distanceKm(ev.lat, ev.lng, office.lat, office.lng) < AWAY_KM) return null;
  return {
    t: new Date(ev.start).getTime(),
    lat: ev.lat,
    lng: ev.lng,
    kind: "event",
    label: ev.title,
    city: nearestCity(ev.lat, ev.lng) ?? ev.location?.split(",").pop()?.trim(),
  };
}

export function inferTrips(ctx: ScoringContext): Trip[] {
  const office = ctx.office;
  if (!office) return [];
  const anchors: Anchor[] = [];

  for (const ev of ctx.calendarEvents ?? []) {
    const a = eventAnchor(ev, office);
    if (a) {
      anchors.push(a);
      // multi-day events (conferences, offsites) anchor their end too
      const end = new Date(ev.end).getTime();
      if (end - a.t > DAY / 2) anchors.push({ ...a, t: end });
    }
  }

  const flights: Transaction[] = [];
  for (const c of ctx.charges ?? []) {
    const m = resolveMerchantSync(c.merchant, c.category);
    if (m.category === "airline") {
      flights.push(c); // bought at home, location tells us nothing
      continue;
    }
    if (distanceKm(c.lat, c.lng, office.lat, office.lng) < AWAY_KM) continue;
    anchors.push({
      t: new Date(c.timestamp).getTime(),
      lat: c.lat,
      lng: c.lng,
      kind: m.category === "hotel" ? "hotel" : "charge",
      label: m.name,
    });
  }

  anchors.sort((a, b) => a.t - b.t);
  const clusters: Cluster[] = [];
  for (const a of anchors) {
    const c = clusters.find(
      (cl) => a.t - cl.end <= CLUSTER_GAP_DAYS * DAY && distanceKm(a.lat, a.lng, cl.lat, cl.lng) <= CLUSTER_KM
    );
    if (c) {
      c.anchors.push(a);
      c.end = Math.max(c.end, a.t);
      c.lat = c.anchors.reduce((s, x) => s + x.lat, 0) / c.anchors.length;
      c.lng = c.anchors.reduce((s, x) => s + x.lng, 0) / c.anchors.length;
    } else {
      clusters.push({ anchors: [a], lat: a.lat, lng: a.lng, start: a.t, end: a.t });
    }
  }

  const trips: Trip[] = [];
  for (const cl of clusters) {
    const events = cl.anchors.filter((a) => a.kind === "event");
    const hotels = cl.anchors.filter((a) => a.kind === "hotel");
    // a lone restaurant charge 100km away isn't a trip; need an event, a hotel, or 2+ days of charges
    const spanDays = (cl.end - cl.start) / DAY;
    if (!events.length && !hotels.length && !(cl.anchors.length >= 3 && spanDays >= 1)) continue;

    // pad the window: arrive the day before the first meeting, leave the day after
    let start = cl.start - DAY;
    let end = cl.end + DAY;
    // stretch to cover "Flight UA 1532 SFO -> EWR" style events right around it (+3h for the airport ride)
    for (const ev of ctx.calendarEvents ?? []) {
      if (!TRAVEL_TITLE.test(ev.title) && ev.kind !== "travel") continue;
      const es = new Date(ev.start).getTime();
      const ee = new Date(ev.end).getTime();
      if (es > end + DAY || ee < start - DAY) continue;
      start = Math.min(start, es - 3 * 60 * 60 * 1000);
      end = Math.max(end, ee + 3 * 60 * 60 * 1000);
    }
    // hotels are often charged at checkout, which is the end of the trip
    if (hotels.length) end = Math.max(end, Math.max(...hotels.map((h) => h.t)) + DAY / 2);

    const nearbyFlights = flights.filter((f) => {
      const t = new Date(f.timestamp).getTime();
      return t >= start - 30 * DAY && t <= end;
    });

    const city = events.find((e) => e.city)?.city ?? nearestCity(cl.lat, cl.lng);
    const evidence = [
      ...events.slice(0, 2).map((e) => `calendar: ${e.label}`),
      ...hotels.slice(0, 1).map((h) => `hotel: ${h.label}`),
      ...nearbyFlights.slice(0, 1).map((f) => `flight: ${resolveMerchantSync(f.merchant, f.category).name}`),
    ];
    trips.push({
      id: `trip-${(city ?? "away").toLowerCase().replace(/\W+/g, "-")}-${new Date(start).toISOString().slice(0, 10)}`,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      lat: cl.lat,
      lng: cl.lng,
      radiusKm: 150,
      city,
      confirmed: events.length > 0 || (ctx.calendarEvents ?? []).some((ev) => isTravelEventFor(ev, start, end)),
      inferred: true,
      evidence,
      events: [...new Set(events.map((e) => e.label))],
    });
  }
  return trips;
}

// a "Flight to NYC" style event without coordinates still confirms a trip on those dates
function isTravelEventFor(ev: CalendarEvent, start: number, end: number): boolean {
  if (!TRAVEL_TITLE.test(ev.title) && ev.kind !== "travel") return false;
  const s = new Date(ev.start).getTime();
  return s >= start - DAY && s <= end;
}

export type TripMatch = { trip: Trip; how: "location" | "dates" | "flight" | "transfer" };

/** Does this charge belong to a trip? Location-aware for trips that have coordinates. */
export function matchTrip(tx: Transaction, trips: Trip[], category: string, office?: ScoringContext["office"]): TripMatch | null {
  const t = new Date(tx.timestamp).getTime();
  let best: TripMatch | null = null;
  const rank = (m: TripMatch) => (m.trip.confirmed === false ? 0 : 2) + (m.how === "location" ? 1 : 0);

  for (const trip of trips) {
    const s = new Date(trip.start).getTime();
    let e = new Date(trip.end).getTime();
    if (!trip.end.includes("T")) e += DAY;
    let m: TripMatch | null = null;

    if (category === "airline") {
      // flights are booked ahead and charged at home
      if (t >= s - 30 * DAY && t <= e) m = { trip, how: "flight" };
    } else if (t >= s && t < e) {
      if (trip.lat == null || trip.lng == null) {
        m = { trip, how: "dates" };
      } else if (distanceKm(tx.lat, tx.lng, trip.lat, trip.lng) <= (trip.radiusKm ?? 150)) {
        m = { trip, how: "location" };
      } else if (
        (category === "rideshare" || category === "taxi" || category === "parking" || category === "transit") &&
        office &&
        distanceKm(tx.lat, tx.lng, office.lat, office.lng) < AWAY_KM &&
        (t - s < 1.5 * DAY || e - t < 1.5 * DAY)
      ) {
        m = { trip, how: "transfer" }; // ride to/from the home airport
      }
    }
    if (m && (!best || rank(m) > rank(best))) best = m;
  }
  return best;
}

export function describeTrip(trip: Trip, timeZone?: string): string {
  const where = trip.city ? `${trip.city} trip` : "work trip";
  return `${where} (${formatDay(trip.start, timeZone)}-${formatDay(trip.end, timeZone)})`;
}
