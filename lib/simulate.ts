// "Simulate day": a scripted day of 20 charges across the 3 seeded employees.
// Jordan is on a day trip to Boston (calendar + email receipts line up), Maya has a client
// dinner in NYC tonight, and everyone has normal personal spend mixed in.
// The dashboard posts each charge to /api/charge, so they go through the real pipeline.
import { z } from "zod";
import type { CalendarEvent, EmailReceipt } from "./types";
import { NY, todayNY, zoned } from "./time";

const BOS_CLIENT = { lat: 42.3555, lng: -71.0565 }; // Financial District
const BOS_HOTEL = { lat: 42.3496, lng: -71.0752 }; // Back Bay
const BOS_STATION = { lat: 42.3523, lng: -71.0552 }; // South Station
const PENN = { lat: 40.7506, lng: -73.9935 };
const OFFICE = { lat: 40.7549, lng: -73.984 };
const NYC_DINNER = { lat: 40.7506, lng: -73.9866 }; // Keens
const HOMES = {
  maya: { lat: 40.7265, lng: -73.9815 },
  jordan: { lat: 40.6782, lng: -73.9442 },
  priya: { lat: 40.7831, lng: -73.9712 },
};
const PHONES = { maya: "+15555550101", jordan: "+15555550102", priya: "+15555550103" } as const;

export const SimCharge = z.object({
  phone: z.string(),
  merchant: z.string(),
  category: z.string(),
  amount: z.number().positive(),
  lat: z.number(),
  lng: z.number(),
  timestamp: z.string(),
});
export type SimCharge = z.infer<typeof SimCharge>;

type Who = keyof typeof PHONES;
type Row = [who: Who, hour: number, minute: number, merchant: string, category: string, amount: number, where: { lat: number; lng: number }, receipt?: boolean];

const SCRIPT: Row[] = [
  ["jordan", 6, 40, "Uber", "rideshare", 31.4, HOMES.jordan, true],
  ["jordan", 7, 5, "Amtrak", "rail", 79.0, PENN, true],
  ["maya", 8, 10, "Equinox", "fitness", 45.0, HOMES.maya],
  ["priya", 9, 15, "Blue Bottle Coffee", "coffee", 6.25, OFFICE],
  ["jordan", 11, 20, "Uber", "rideshare", 14.85, BOS_STATION, true],
  ["maya", 11, 45, "Staples", "office_supplies", 64.18, OFFICE, true],
  ["priya", 12, 20, "Sweetgreen", "restaurant", 15.9, OFFICE],
  ["priya", 23, 10, "Lyft", "rideshare", 38.25, OFFICE, true],
  ["jordan", 12, 35, "Legal Sea Foods", "restaurant", 58.4, BOS_CLIENT, true],
  ["maya", 13, 5, "CVS Pharmacy", "pharmacy", 21.37, OFFICE],
  ["jordan", 15, 50, "Uber", "rideshare", 18.2, BOS_CLIENT, true],
  ["jordan", 16, 30, "Omni Parker House", "hotel", 289.0, BOS_HOTEL, true],
  ["maya", 17, 25, "Whole Foods Market", "groceries", 87.12, HOMES.maya],
  ["jordan", 18, 5, "Uber", "rideshare", 16.4, BOS_HOTEL, true],
  ["priya", 18, 40, "Netflix", "subscription", 15.49, HOMES.priya],
  ["maya", 21, 10, "Keens Steakhouse", "restaurant", 186.5, NYC_DINNER, true],
  ["maya", 21, 40, "Uber", "rideshare", 27.6, NYC_DINNER, true],
  ["jordan", 19, 15, "Amtrak", "rail", 134.0, BOS_STATION, true],
  ["priya", 20, 30, "Carbone", "restaurant", 142.8, OFFICE, true],
  ["jordan", 22, 45, "Uber", "rideshare", 33.1, PENN, true],
];

const EMP_IDS: Record<Who, string> = { maya: "emp_maya", jordan: "emp_jordan", priya: "emp_priya" };

export type Simulation = {
  charges: SimCharge[];
  events: CalendarEvent[];
  receipts: EmailReceipt[];
};

export function buildSimulation(now = new Date()): Simulation {
  // replay the most recent weekday so work-hours signals behave on a weekend demo too
  const day = todayNY(now);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  const at = (h: number, m: number) => zoned(day, h, m, NY).toISOString();
  const ymd = day.toISOString().slice(0, 10);

  const events: CalendarEvent[] = [
    {
      id: `sim_${ymd}_bos`,
      employeeId: EMP_IDS.jordan,
      title: "Boston: Globex QBR",
      kind: "travel",
      start: at(6, 0),
      end: at(23, 30),
      location: { ...BOS_CLIENT, label: "Boston" },
    },
    {
      id: `sim_${ymd}_lunch`,
      employeeId: EMP_IDS.jordan,
      title: "Lunch w/ Globex finance team",
      kind: "client_dinner",
      start: at(12, 0),
      end: at(13, 30),
      location: { ...BOS_CLIENT, label: "Legal Sea Foods" },
    },
    {
      id: `sim_${ymd}_dinner`,
      employeeId: EMP_IDS.maya,
      title: "Dinner w/ Initech",
      kind: "client_dinner",
      start: at(19, 0),
      end: at(21, 0),
      location: { ...NYC_DINNER, label: "Keens Steakhouse" },
    },
    {
      id: `sim_${ymd}_candidate`,
      employeeId: EMP_IDS.priya,
      title: "Lunch w/ candidate",
      kind: "meeting",
      start: at(12, 0),
      end: at(13, 0),
      location: { ...OFFICE, label: "Sweetgreen" },
    },
    {
      id: `sim_${ymd}_team`,
      employeeId: EMP_IDS.priya,
      title: "Team dinner (optional)",
      kind: "meeting",
      start: at(19, 30),
      end: at(21, 30),
      location: { ...OFFICE, label: "Carbone" },
    },
  ];

  const charges: SimCharge[] = SCRIPT.map(([who, h, m, merchant, category, amount, where]) => ({
    phone: PHONES[who],
    merchant,
    category,
    amount,
    lat: where.lat,
    lng: where.lng,
    timestamp: at(h, m),
  }));

  const receipts: EmailReceipt[] = SCRIPT.flatMap(([who, h, m, merchant, , amount, , receipt]) =>
    receipt
      ? [{ employeeId: EMP_IDS[who], merchant, amount, timestamp: at(h, m + 3), subject: `Your receipt from ${merchant} [sim ${ymd}]` }]
      : [],
  );

  return { charges, events, receipts };
}
