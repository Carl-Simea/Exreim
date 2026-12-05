// Static world for the dataset: offices, travel cities, roles, and merchants with the messy
// descriptors real card feeds send ("SQ *JOES COFFEE 4421", "AMZN Mktp US*2K4L19").

export type CityKey = "nyc" | "chi" | "sf" | "bos" | "aus" | "sea" | "la" | "den";

export type City = { key: CityKey; name: string; state: string; lat: number; lng: number; tz: string; office: boolean };

export const CITIES: Record<CityKey, City> = {
  nyc: { key: "nyc", name: "New York", state: "NY", lat: 40.7549, lng: -73.984, tz: "America/New_York", office: true },
  chi: { key: "chi", name: "Chicago", state: "IL", lat: 41.8837, lng: -87.6324, tz: "America/Chicago", office: true },
  sf: { key: "sf", name: "San Francisco", state: "CA", lat: 37.7897, lng: -122.3942, tz: "America/Los_Angeles", office: true },
  bos: { key: "bos", name: "Boston", state: "MA", lat: 42.3555, lng: -71.0565, tz: "America/New_York", office: false },
  aus: { key: "aus", name: "Austin", state: "TX", lat: 30.2672, lng: -97.7431, tz: "America/Chicago", office: false },
  sea: { key: "sea", name: "Seattle", state: "WA", lat: 47.6062, lng: -122.3321, tz: "America/Los_Angeles", office: false },
  la: { key: "la", name: "Los Angeles", state: "CA", lat: 34.0522, lng: -118.2437, tz: "America/Los_Angeles", office: false },
  den: { key: "den", name: "Denver", state: "CO", lat: 39.7392, lng: -104.9903, tz: "America/Denver", office: false },
};

export const AIRPORTS: Record<CityKey, { code: string; lat: number; lng: number }> = {
  nyc: { code: "LGA", lat: 40.7769, lng: -73.874 },
  chi: { code: "ORD", lat: 41.9742, lng: -87.9073 },
  sf: { code: "SFO", lat: 37.6213, lng: -122.379 },
  bos: { code: "BOS", lat: 42.3656, lng: -71.0096 },
  aus: { code: "AUS", lat: 30.1975, lng: -97.6664 },
  sea: { code: "SEA", lat: 47.4502, lng: -122.3088 },
  la: { code: "LAX", lat: 33.9416, lng: -118.4085 },
  den: { code: "DEN", lat: 39.8561, lng: -104.6737 },
};

export type Role = "sales" | "account exec" | "engineer" | "product" | "design" | "ops" | "marketing" | "exec" | "customer success";

/** How much each role travels / takes clients out (per week) */
export const ROLE_PROFILE: Record<Role, { clientMealsPerWeek: number; tripsPer90d: number; saas: string[] }> = {
  sales: { clientMealsPerWeek: 1.6, tripsPer90d: 3, saas: ["LINKEDIN SALES NAV"] },
  "account exec": { clientMealsPerWeek: 1.2, tripsPer90d: 2.5, saas: ["ZOOM.US 888-799-9666"] },
  engineer: { clientMealsPerWeek: 0.05, tripsPer90d: 0.4, saas: ["GITHUB, INC.", "AWS EMEA", "VERCEL INC."] },
  product: { clientMealsPerWeek: 0.3, tripsPer90d: 0.8, saas: ["FIGMA MONTHLY", "LINEAR APP"] },
  design: { clientMealsPerWeek: 0.1, tripsPer90d: 0.4, saas: ["FIGMA MONTHLY", "ADOBE *CREATIVE CLD"] },
  ops: { clientMealsPerWeek: 0.2, tripsPer90d: 0.6, saas: ["NOTION LABS INC"] },
  marketing: { clientMealsPerWeek: 0.5, tripsPer90d: 1.2, saas: ["CANVA* 04123-55"] },
  exec: { clientMealsPerWeek: 1.4, tripsPer90d: 2.5, saas: [] },
  "customer success": { clientMealsPerWeek: 0.8, tripsPer90d: 1.5, saas: ["ZOOM.US 888-799-9666"] },
};

export const CLIENTS = [
  "Northwind", "Globex", "Initech", "Umbrella Health", "Stark Logistics", "Wayne Capital", "Hooli", "Pied Piper",
  "Soylent Foods", "Vandelay Imports", "Cyberdyne", "Tyrell Bio", "Massive Dynamic", "Wonka Labs", "Acme Retail",
];

/** Messy descriptor builder: {n} -> random store number, {N} -> long ref, {city} {ST} */
export type Merchant = {
  name: string;
  /** card-network category as it shows up in the feed */
  card: string;
  descriptors: string[];
  amount: [number, number];
  /** typical line items for receipts: [name, price range, alcohol?] */
  items?: [string, [number, number], boolean?][];
  /** restaurants etc. add tax+tip */
  tip?: boolean;
};

export const LOCAL: Record<"coffee" | "lunch" | "fancy" | "casual" | "bar", Merchant[]> = {
  coffee: [
    { name: "Starbucks", card: "Eating Places, Restaurants", descriptors: ["STARBUCKS STORE {n}", "SBUX #{n} {city} {ST}"], amount: [4, 9], items: [["Latte", [4.5, 6.5]], ["Croissant", [3.5, 4.5]]] },
    { name: "Blue Bottle Coffee", card: "Eating Places, Restaurants", descriptors: ["BLUE BOTTLE COFFEE", "SQ *BLUE BOTTLE {n}"], amount: [5, 12], items: [["Cappuccino", [5, 6.5]], ["Scone", [4, 5]]] },
    { name: "Joe Coffee", card: "Eating Places, Restaurants", descriptors: ["SQ *JOES COFFEE {n}", "JOE COFFEE CO"], amount: [4, 10], items: [["Cold brew", [4.5, 6]]] },
    { name: "Peet's Coffee", card: "Eating Places, Restaurants", descriptors: ["PEETS #{n}", "PEET'S COFFEE {city}"], amount: [4, 9], items: [["Drip coffee", [3, 4]]] },
  ],
  lunch: [
    { name: "Sweetgreen", card: "Eating Places, Restaurants", descriptors: ["SWEETGREEN {city}", "SQ *SWEETGREEN {n}"], amount: [12, 19], items: [["Harvest bowl", [13, 16]]] },
    { name: "Chipotle", card: "Fast Food Restaurants", descriptors: ["CHIPOTLE {n}", "CHIPOTLE ONLINE"], amount: [11, 17], items: [["Burrito bowl", [11, 14]]] },
    { name: "Pret A Manger", card: "Fast Food Restaurants", descriptors: ["PRET A MANGER {n}", "PRET A MANGER US"], amount: [9, 16], items: [["Sandwich", [8, 11]], ["Soup", [5, 7]]] },
    { name: "Dig", card: "Eating Places, Restaurants", descriptors: ["DIG INN {n}", "TST* DIG {city}"], amount: [12, 18], items: [["Market plate", [13, 16]]] },
    { name: "Shake Shack", card: "Fast Food Restaurants", descriptors: ["SHAKE SHACK {n}", "TST* SHAKE SHACK"], amount: [12, 22], items: [["ShackBurger", [8, 10]], ["Fries", [4, 5]]] },
  ],
  fancy: [
    { name: "Keens Steakhouse", card: "Eating Places, Restaurants", descriptors: ["TST* KEENS STEAKHOUSE", "KEENS STEAKHOUSE {city} {ST}"], amount: [140, 520], tip: true, items: [["Mutton chop", [62, 72]], ["Ribeye", [68, 79]], ["Creamed spinach", [16, 18]], ["Cabernet, bottle", [85, 140], true], ["Old Fashioned", [19, 23], true]] },
    { name: "RPM Steak", card: "Eating Places, Restaurants", descriptors: ["RPM STEAK {city}", "SQ *RPM STEAK"], amount: [150, 600], tip: true, items: [["Filet", [58, 70]], ["Caesar", [17, 19]], ["Pinot noir, glass", [18, 24], true], ["Martini", [18, 22], true]] },
    { name: "House of Prime Rib", card: "Eating Places, Restaurants", descriptors: ["HOUSE OF PRIME RIB", "TST* HOUSE OF PRIME RIB"], amount: [120, 450], tip: true, items: [["Prime rib", [55, 62]], ["Yorkshire pudding", [0, 0]], ["Red wine, glass", [16, 22], true]] },
    { name: "The Smith", card: "Eating Places, Restaurants", descriptors: ["THE SMITH {city}", "TST* THE SMITH {n}"], amount: [90, 380], tip: true, items: [["Steak frites", [38, 44]], ["Burrata", [21, 24]], ["IPA", [9, 11], true], ["Sparkling water", [7, 9]]] },
    { name: "Legal Sea Foods", card: "Eating Places, Restaurants", descriptors: ["LEGAL SEA FOODS {n}", "LEGAL SEAFOODS {city}"], amount: [80, 360], tip: true, items: [["Lobster roll", [34, 39]], ["Chowder", [11, 13]], ["Sauvignon blanc", [14, 17], true]] },
  ],
  casual: [
    { name: "Joe's Pizza", card: "Eating Places, Restaurants", descriptors: ["JOES PIZZA {city}", "SQ *JOE'S PIZZA"], amount: [8, 40], items: [["Pie", [24, 28]], ["Slice", [4, 5]]] },
    { name: "Lucali", card: "Eating Places, Restaurants", descriptors: ["LUCALI BROOKLYN", "TST* LUCALI"], amount: [40, 140], tip: true, items: [["Pizza", [32, 36]], ["Calzone", [26, 30]], ["BYOB corkage", [0, 0]]] },
    { name: "Taqueria Cancun", card: "Eating Places, Restaurants", descriptors: ["TAQUERIA CANCUN {n}"], amount: [12, 45], items: [["Super burrito", [11, 14]]] },
    { name: "Ramen Takumi", card: "Eating Places, Restaurants", descriptors: ["RAMEN TAKUMI", "SQ *RAMEN TAKUMI {n}"], amount: [18, 60], tip: true, items: [["Tonkotsu ramen", [17, 19]], ["Sapporo", [7, 8], true]] },
  ],
  bar: [
    { name: "The Dead Rabbit", card: "Drinking Places (Alcoholic Beverages)", descriptors: ["TST* DEAD RABBIT", "THE DEAD RABBIT GROCERY"], amount: [25, 140], tip: true, items: [["Irish coffee", [16, 18], true], ["Guinness", [10, 11], true]] },
    { name: "Local Tavern", card: "Drinking Places (Alcoholic Beverages)", descriptors: ["SQ *{city} TAVERN {n}", "TAVERN ON MAIN"], amount: [20, 110], tip: true, items: [["Draft beer", [8, 10], true], ["Wings", [14, 16]]] },
  ],
};

export const CHAINS: Record<string, Merchant> = {
  uber: { name: "Uber", card: "Taxicabs/Limousines", descriptors: ["UBER *TRIP", "UBER   *TRIP HELP.UBER.COM", "UBER* TRIP {N}"], amount: [11, 48] },
  lyft: { name: "Lyft", card: "Taxicabs/Limousines", descriptors: ["LYFT *RIDE {DOW} {H}PM", "LYFT   *RIDE"], amount: [10, 45] },
  ubereats: { name: "Uber Eats", card: "Eating Places, Restaurants", descriptors: ["UBER *EATS", "UBER* EATS PENDING"], amount: [18, 55], items: [["Delivery order", [15, 45]]] },
  doordash: { name: "DoorDash", card: "Eating Places, Restaurants", descriptors: ["DD *DOORDASH {rest}", "DOORDASH*{rest}"], amount: [20, 65], items: [["Delivery order", [18, 55]]] },
  amazon: { name: "Amazon", card: "Misc General Merchandise", descriptors: ["AMZN Mktp US*{N}", "AMAZON.COM*{N} AMZN.COM/BILL WA", "Amazon.com*{N}"], amount: [12, 180] },
  wholefoods: { name: "Whole Foods Market", card: "Grocery Stores, Supermarkets", descriptors: ["WHOLEFDS {city3} {n}", "WHOLE FOODS #{n}"], amount: [22, 210] },
  traderjoes: { name: "Trader Joe's", card: "Grocery Stores, Supermarkets", descriptors: ["TRADER JOE S #{n}", "TRADER JOES #{n} {city}"], amount: [18, 120] },
  cvs: { name: "CVS Pharmacy", card: "Drug Stores and Pharmacies", descriptors: ["CVS/PHARMACY #{n}", "CVS/PHARM {n}-{city}"], amount: [5, 70] },
  walgreens: { name: "Walgreens", card: "Drug Stores and Pharmacies", descriptors: ["WALGREENS #{n}", "WAG #{n}"], amount: [5, 60] },
  target: { name: "Target", card: "Discount Stores", descriptors: ["TARGET {n8}", "TARGET.COM *"], amount: [15, 160] },
  staples: { name: "Staples", card: "Stationery, Office Supplies", descriptors: ["STAPLES {n}", "STAPLES DIRECT"], amount: [14, 190] },
  netflix: { name: "Netflix", card: "Digital Goods: Media", descriptors: ["NETFLIX.COM", "NETFLIX.COM 866-579-7172 CA"], amount: [15.49, 22.99] },
  spotify: { name: "Spotify", card: "Digital Goods: Media", descriptors: ["SPOTIFY USA", "Spotify P{N}"], amount: [11.99, 11.99] },
  equinox: { name: "Equinox", card: "Health Clubs/Fitness", descriptors: ["EQUINOX #{n}", "EQUINOX FITNESS"], amount: [260, 300] },
  shell: { name: "Shell", card: "Service Stations", descriptors: ["SHELL OIL {n8}", "SHELL SERVICE STATION"], amount: [28, 75] },
  uniqlo: { name: "Uniqlo", card: "Family Clothing Stores", descriptors: ["UNIQLO USA {n}", "UNIQLO {city}"], amount: [30, 160] },
  wework: { name: "WeWork", card: "Business Services", descriptors: ["WEWORK {n}", "WWW.WEWORK.COM"], amount: [35, 95] },
  fedex: { name: "FedEx", card: "Courier Services", descriptors: ["FEDEX {n8}", "FEDEX OFFIC{n}"], amount: [12, 85] },
  hudson: { name: "Hudson News", card: "Newsstands", descriptors: ["HUDSON NEWS {AP}", "HUDSONGROUP {AP} {n}"], amount: [4, 28] },
};

export const AIRLINES: Merchant[] = [
  { name: "Delta Air Lines", card: "Airlines, Air Carriers", descriptors: ["DELTA AIR {N}", "DELTA AIR LINES ATLANTA"], amount: [180, 620] },
  { name: "United Airlines", card: "Airlines, Air Carriers", descriptors: ["UNITED {N}", "UNITED AIRLINES HOUSTON TX"], amount: [170, 640] },
  { name: "American Airlines", card: "Airlines, Air Carriers", descriptors: ["AMERICAN AIR{N}", "AA INFLIGHT"], amount: [160, 600] },
  { name: "JetBlue", card: "Airlines, Air Carriers", descriptors: ["JETBLUE {N}", "JETBLUE AIRWAYS"], amount: [120, 480] },
];

export const HOTELS: Merchant[] = [
  { name: "Marriott", card: "Lodging - Hotels, Motels, Resorts", descriptors: ["MARRIOTT {city} DTWN", "COURTYARD BY MARRIOTT {n}"], amount: [210, 420] },
  { name: "Hilton", card: "Lodging - Hotels, Motels, Resorts", descriptors: ["HILTON HOTELS {city}", "HAMPTON INN {city}"], amount: [180, 390] },
  { name: "Hyatt", card: "Lodging - Hotels, Motels, Resorts", descriptors: ["HYATT REGENCY {city}", "HYATT HOTELS {n}"], amount: [220, 450] },
  { name: "Ace Hotel", card: "Lodging - Hotels, Motels, Resorts", descriptors: ["ACE HOTEL {city}", "ACE HOTEL & SWIM CLUB"], amount: [240, 480] },
];

export const AMAZON_ITEMS: { work: [string, number][]; personal: [string, number][] } = {
  work: [["USB-C hub", 39.99], ["Printer paper, 5 ream", 32.49], ["Laptop stand", 45.99], ["HDMI cable 2-pack", 14.99], ["Whiteboard markers", 12.99], ["Shipping boxes", 24.99]],
  personal: [["Phone case", 19.99], ["Running socks", 16.99], ["Kindle book", 12.99], ["Dog treats", 18.49], ["Shampoo", 11.99], ["Board game", 34.99]],
};

export const PHARMACY_ITEMS: { work: [string, number][]; personal: [string, number][] } = {
  work: [["Printer ink", 29.99], ["Batteries AA 8pk", 11.49], ["Paper towels (office)", 9.99]],
  personal: [["Toothpaste", 5.49], ["Ibuprofen", 8.99], ["Shampoo", 7.99], ["Allergy pills", 14.99], ["Vitamins", 12.49]],
};

export const FIRST = ["Maya", "Jordan", "Priya", "Sam", "Alex", "Taylor", "Chris", "Nia", "Diego", "Hana", "Omar", "Lena", "Marcus", "Ava", "Ethan", "Zoe", "Ravi", "Grace", "Leo", "Ines", "Kenji", "Sofia", "Noah", "Amara", "Ben"];
export const LAST = ["Chen", "Ellis", "Raman", "Okafor", "Kim", "Brooks", "Novak", "Adeyemi", "Garcia", "Sato", "Haddad", "Fischer", "Bell", "Nguyen", "Park", "Rossi", "Iyer", "Lee", "Moreau", "Silva", "Tanaka", "Romero", "Cohen", "Mensah", "Walsh"];
