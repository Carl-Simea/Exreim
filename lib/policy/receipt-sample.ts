/**
 * Sample receipts drawn in code, so their line boxes are known exactly. They are what the receipt
 * page shows before anyone uploads a photo, and the mock for Gemini vision when there's no key:
 * the same shape Gemini returns (items with box_2d, 0-1000), on an image we can render anywhere.
 * Pure, client-safe.
 */
import type { LineItem } from "./types";
import type { Receipt } from "./receipt";

export type SampleName = "cvs" | "dinner";
export const SAMPLE_NAMES: SampleName[] = ["cvs", "dinner"];
export const isSampleName = (s: unknown): s is SampleName => s === "cvs" || s === "dinner";

type Line = { code: string; detail: string; item: Omit<LineItem, "box"> };

type Spec = {
  merchant: string;
  /** card category the charge would carry, fed to the engine's category match */
  category: string;
  lines: Line[];
  taxLabel: string;
  taxRate: number;
  /** tip as a fraction of the subtotal, or null for none */
  tipRate: number | null;
  /** brand mark at the top */
  logo: { text: string; size: number; extra: string };
  header: [string, string];
  meta: [string, string];
  card: string;
  footnote: string;
  thanks: string;
};

export type Sample = {
  name: SampleName;
  /** short label for toggles */
  label: string;
  category: string;
  receipt: Receipt;
  size: { width: number; height: number };
  svg: () => string;
};

const W = 560;
const LINE = 50;
const TOP = 232;

const r2 = (n: number) => Math.round(n * 100) / 100;
const yOf = (i: number) => TOP + i * LINE;
const norm = (v: number, of: number) => Math.round((v / of) * 1000);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (n: number) => n.toFixed(2);

function build(name: SampleName, label: string, spec: Spec): Sample {
  const { lines } = spec;
  const subtotal = r2(lines.reduce((s, l) => s + l.item.price, 0));
  const tax = r2(subtotal * spec.taxRate);
  const tip = spec.tipRate == null ? null : r2(subtotal * spec.tipRate);
  const total = r2(subtotal + tax + (tip ?? 0));
  const extraRows = tip == null ? 0 : 26;
  const H = TOP + lines.length * LINE + 330 + extraRows;

  const receipt: Receipt = {
    merchant: spec.merchant,
    total,
    subtotal,
    tax,
    tip,
    items: lines.map((l, i) => ({
      ...l.item,
      box: [norm(yOf(i) - 24, H), norm(28, W), norm(yOf(i) + 20, H), norm(W - 28, W)],
    })),
  };

  const svg = () => {
    const mono = `font-family="ui-monospace, 'SF Mono', Menlo, Consolas, monospace"`;
    const t = (x: number, y: number, s: string, size = 17, anchor = "start", extra = "") =>
      `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" ${/\bfill=/.test(extra) ? "" : `fill="#2b2b2b" `}${mono} ${extra}>${esc(s)}</text>`;
    const dash = (y: number) => `<line x1="28" y1="${y}" x2="${W - 28}" y2="${y}" stroke="#9a9a9a" stroke-dasharray="6 5" stroke-width="1.2"/>`;
    // paper with torn top and bottom edges
    const pts: string[] = [];
    for (let x = 0; x <= W; x += 14) pts.push(`${x},8`, `${Math.min(W, x + 7)},1`);
    pts.push(`${W},8`, `${W},${H - 8}`);
    for (let x = W; x >= 0; x -= 14) pts.push(`${x},${H - 8}`, `${Math.max(0, x - 7)},${H - 1}`);
    pts.push(`0,${H - 8}`);
    const after = yOf(lines.length) - 6;
    const bars = Array.from({ length: 46 }, (_, i) => {
      const w = [2, 1, 3, 1, 2, 4, 1][(i * 7) % 7];
      return `<rect x="${110 + i * 7.4}" y="${H - 120}" width="${w}" height="54" fill="#222"/>`;
    }).join("");
    const tipRow = tip == null ? "" : `${t(40, after + 88, `TIP ${Math.round((spec.tipRate ?? 0) * 100)}%`)}${t(W - 40, after + 88, money(tip), 17, "end")}`;
    const o = extraRows;

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs>
  <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fdfcf8"/><stop offset="1" stop-color="#f1efe8"/></linearGradient>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.05 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
</defs>
<polygon points="${pts.join(" ")}" fill="url(#paper)"/>
<rect x="0" y="0" width="${W}" height="${H}" filter="url(#grain)" opacity="0.6"/>
${t(W / 2, 78, spec.logo.text, spec.logo.size, "middle", spec.logo.extra)}
${t(W / 2, 112, spec.header[0], 15, "middle")}
${t(W / 2, 134, spec.header[1], 15, "middle")}
${t(40, 176, spec.meta[0], 15)}${t(W - 40, 176, spec.meta[1], 15, "end")}
${dash(196)}
${lines.map((l, i) => `${t(40, yOf(i), l.code)}${t(W - 40, yOf(i), money(l.item.price), 17, "end")}${t(56, yOf(i) + 17, l.detail, 12, "start", `fill="#7a7a7a"`)}`).join("\n")}
${dash(after)}
${t(40, after + 36, "SUBTOTAL")}${t(W - 40, after + 36, money(subtotal), 17, "end")}
${t(40, after + 62, spec.taxLabel)}${t(W - 40, after + 62, money(tax), 17, "end")}
${tipRow}
${t(40, after + 98 + o, "TOTAL", 21, "start", `font-weight="700"`)}${t(W - 40, after + 98 + o, money(total), 21, "end", `font-weight="700"`)}
${t(40, after + 128 + o, spec.card)}${t(W - 40, after + 128 + o, money(total), 17, "end")}
${t(W / 2, after + 164 + o, spec.footnote, 13, "middle", `fill="#7a7a7a"`)}
${bars}
${t(W / 2, H - 46, spec.thanks, 13, "middle", `fill="#7a7a7a"`)}
</svg>`;
  };

  return { name, label, category: spec.category, receipt, size: { width: W, height: H }, svg };
}

const CVS = build("cvs", "Pharmacy run", {
  merchant: "Corner Pharmacy",
  category: "",
  lines: [
    { code: "ULTRA SOFT TP 12PK", detail: "1 @ 14.20  #031700", item: { name: "Ultra Soft Toilet Paper 12pk", quantity: 1, price: 14.2, purpose: "work" } },
    { code: "COPY PAPER 500CT", detail: "1 @ 10.99  #886112", item: { name: "Copy Paper 500 sheets", quantity: 1, price: 10.99, purpose: "work" } },
    { code: "AA BATTERIES 8PK", detail: "1 @ 8.99  #041333", item: { name: "AA batteries 8pk", quantity: 1, price: 8.99, purpose: "work" } },
    { code: "CLASSIC SHAMPOO 13.5OZ", detail: "1 @ 6.49  #037000", item: { name: "Classic Clean Shampoo", quantity: 1, price: 6.49, purpose: "personal" } },
    { code: "CIGARETTES KS BOX", detail: "1 @ 12.85  ID VERIFIED", item: { name: "Cigarettes, king size box", quantity: 1, price: 12.85, purpose: "personal" } },
  ],
  taxLabel: "NY TAX 6.250%",
  taxRate: 0.0625,
  tipRate: null,
  logo: { text: "Corner Pharmacy", size: 36, extra: `font-weight="700" fill="#0f766e" style="letter-spacing:-1px"` },
  header: ["STORE #4471  1 PENN PLAZA", "NEW YORK, NY 10119  (212) 555-0144"],
  meta: ["12/04/26  2:41 PM", "REG 03 TRN 8812"],
  card: "VISA ************4412",
  footnote: "Rewards card #*****8830",
  thanks: "THANK YOU FOR SHOPPING THE CORNER",
});

const DINNER = build("dinner", "Client dinner", {
  merchant: "Bayside Grill",
  // a restaurant charge: the card network's category is what puts it under meals
  category: "restaurant",
  lines: [
    { code: "2 GRILLED SALMON", detail: "2 @ 34.00", item: { name: "Grilled Salmon", quantity: 2, price: 68 } },
    { code: "RIBEYE 24OZ SHARE", detail: "1 @ 72.00", item: { name: "Ribeye Steak for two", quantity: 1, price: 72 } },
    { code: "CAESAR SALAD", detail: "1 @ 24.00", item: { name: "Caesar salad", quantity: 1, price: 24 } },
    { code: "BAROLO BTL 2017", detail: "1 @ 210.00  RED WINE", item: { name: "Barolo 2017 red wine (bottle)", quantity: 1, price: 210 } },
    { code: "2 SPARKLING WATER 750", detail: "2 @ 9.00", item: { name: "Sparkling water", quantity: 2, price: 18 } },
  ],
  taxLabel: "NY TAX 8.875%",
  taxRate: 0.08875,
  tipRate: 0.2,
  logo: { text: "BAYSIDE GRILL", size: 34, extra: `font-weight="700" fill="#b45309" style="letter-spacing:5px"` },
  header: ["41 WATER ST", "NEW YORK, NY 10004  (212) 555-0193"],
  meta: ["12/03/26  8:52 PM", "TBL 14  GUESTS 2"],
  card: "AMEX ***********1009",
  footnote: "SERVER: DANA  CHK #20417",
  thanks: "THANK YOU. SEE YOU NEXT TIME.",
});

const SAMPLES: Record<SampleName, Sample> = { cvs: CVS, dinner: DINNER };

export function getSample(name: SampleName = "cvs"): Sample {
  return SAMPLES[name] ?? CVS;
}

export const SAMPLE_RECEIPT: Receipt = CVS.receipt;
export const SAMPLE_RECEIPT_SIZE = CVS.size;
/** The Corner Pharmacy receipt as an SVG photo-ish scan. */
export const sampleReceiptSvg = (): string => CVS.svg();

export const DINNER_RECEIPT: Receipt = DINNER.receipt;
export const DINNER_RECEIPT_SIZE = DINNER.size;
/** The Bayside Grill client-dinner receipt as an SVG photo-ish scan. */
export const dinnerReceiptSvg = (): string => DINNER.svg();
