/**
 * A sample receipt drawn in code, so its line boxes are known exactly. It is what the receipt
 * page shows before anyone uploads a photo, and the mock for Gemini vision when there's no key:
 * the same shape Gemini returns (items with box_2d, 0-1000), on an image we can render anywhere.
 * Pure, client-safe.
 */
import type { LineItem } from "./types";
import type { Receipt } from "./receipt";

const W = 560;
const LINE = 50;
const TOP = 232;

type Line = { code: string; detail: string; item: Omit<LineItem, "box"> };

const LINES: Line[] = [
  { code: "CHRMN ULTRA SFT 12PK", detail: "1 @ 14.20  #031700", item: { name: "Charmin Ultra Soft Toilet Paper 12pk", quantity: 1, price: 14.2, purpose: "work" } },
  { code: "HP COPY PAPER 500CT", detail: "1 @ 10.99  #886112", item: { name: "HP Copy Paper 500 sheets", quantity: 1, price: 10.99, purpose: "work" } },
  { code: "DURACELL AA 8PK", detail: "1 @ 8.99  #041333", item: { name: "Duracell AA batteries 8pk", quantity: 1, price: 8.99, purpose: "work" } },
  { code: "H&S CLSC CLN SHMP 13.5", detail: "1 @ 6.49  #037000", item: { name: "Head & Shoulders Classic Clean Shampoo", quantity: 1, price: 6.49, purpose: "personal" } },
  { code: "MARLBORO GOLD KS BOX", detail: "1 @ 12.85  ID VERIFIED", item: { name: "Marlboro Gold cigarettes", quantity: 1, price: 12.85, purpose: "personal" } },
];

const SUBTOTAL = Math.round(LINES.reduce((s, l) => s + l.item.price, 0) * 100) / 100;
const TAX = Math.round(SUBTOTAL * 0.0625 * 100) / 100;
const TOTAL = Math.round((SUBTOTAL + TAX) * 100) / 100;
const H = TOP + LINES.length * LINE + 330;

const yOf = (i: number) => TOP + i * LINE;
const norm = (v: number, of: number) => Math.round((v / of) * 1000);

export const SAMPLE_RECEIPT: Receipt = {
  merchant: "CVS Pharmacy",
  total: TOTAL,
  subtotal: SUBTOTAL,
  tax: TAX,
  tip: null,
  items: LINES.map((l, i) => ({
    ...l.item,
    box: [norm(yOf(i) - 24, H), norm(28, W), norm(yOf(i) + 20, H), norm(W - 28, W)],
  })),
};

export const SAMPLE_RECEIPT_SIZE = { width: W, height: H };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (n: number) => n.toFixed(2);

/** The receipt as an SVG photo-ish scan. */
export function sampleReceiptSvg(): string {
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
  const after = yOf(LINES.length) - 6;
  const bars = Array.from({ length: 46 }, (_, i) => {
    const w = [2, 1, 3, 1, 2, 4, 1][(i * 7) % 7];
    return `<rect x="${110 + i * 7.4}" y="${H - 120}" width="${w}" height="54" fill="#222"/>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs>
  <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fdfcf8"/><stop offset="1" stop-color="#f1efe8"/></linearGradient>
  <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.05 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
</defs>
<polygon points="${pts.join(" ")}" fill="url(#paper)"/>
<rect x="0" y="0" width="${W}" height="${H}" filter="url(#grain)" opacity="0.6"/>
${t(W / 2, 78, "CVS pharmacy", 38, "middle", `font-weight="700" fill="#cc0000" style="letter-spacing:-1px"`)}
${t(W / 2, 112, "STORE #4471  1 PENN PLAZA", 15, "middle")}
${t(W / 2, 134, "NEW YORK, NY 10119  (212) 555-0144", 15, "middle")}
${t(40, 176, "12/04/26  2:41 PM", 15)}${t(W - 40, 176, "REG 03 TRN 8812", 15, "end")}
${dash(196)}
${LINES.map((l, i) => `${t(40, yOf(i), l.code)}${t(W - 40, yOf(i), money(l.item.price), 17, "end")}${t(56, yOf(i) + 17, l.detail, 12, "start", `fill="#7a7a7a"`)}`).join("\n")}
${dash(after)}
${t(40, after + 36, "SUBTOTAL")}${t(W - 40, after + 36, money(SUBTOTAL), 17, "end")}
${t(40, after + 62, "NY TAX 6.250%")}${t(W - 40, after + 62, money(TAX), 17, "end")}
${t(40, after + 98, "TOTAL", 21, "start", `font-weight="700"`)}${t(W - 40, after + 98, money(TOTAL), 21, "end", `font-weight="700"`)}
${t(40, after + 128, "VISA ************4412")}${t(W - 40, after + 128, money(TOTAL), 17, "end")}
${t(W / 2, after + 164, "ExtraCare card #*****8830", 13, "middle", `fill="#7a7a7a"`)}
${bars}
${t(W / 2, H - 46, "THANK YOU. SHOP 24 HOURS AT CVS.COM", 13, "middle", `fill="#7a7a7a"`)}
</svg>`;
}
