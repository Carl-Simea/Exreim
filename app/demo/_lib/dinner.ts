/** The client dinner receipt, drawn in code so each line's box is exact. Client-safe. */
import type { Box } from "@/lib/policy/types";
import { DINNER } from "./scenarios";

const W = 520;
const TOP = 222;
const LINE = 52;
const SUB = 76;
const TAX = 6.75;
const TIP = 6.17;
export const DINNER_H = TOP + DINNER.items.length * LINE + 300;
export const DINNER_SIZE = { width: W, height: 0 + DINNER_H };

const y = (i: number) => TOP + i * LINE;
const n = (v: number, of: number) => Math.round((v / of) * 1000);
export const DINNER_LINE_BOXES: Box[] = DINNER.items.map((_, i) => [n(y(i) - 26, DINNER_H), n(26, W), n(y(i) + 20, DINNER_H), n(W - 26, W)]);

const CODES = ["1 GRILLED SALMON", "1 RIBEYE 12OZ", "2 DRAFT IPA"]; // what the printer abbreviates
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function dinnerSvg(): string {
  const font = `font-family="ui-monospace, Menlo, Consolas, monospace"`;
  const t = (x: number, yy: number, s: string, size = 17, anchor = "start", extra = "") =>
    `<text x="${x}" y="${yy}" font-size="${size}" text-anchor="${anchor}" ${/fill=/.test(extra) ? "" : 'fill="#262626" '}${font} ${extra}>${esc(s)}</text>`;
  const dash = (yy: number) => `<line x1="26" y1="${yy}" x2="${W - 26}" y2="${yy}" stroke="#9a9a9a" stroke-dasharray="6 5"/>`;
  const after = y(DINNER.items.length) - 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${DINNER_H}" width="${W}" height="${DINNER_H}">
<rect width="${W}" height="${DINNER_H}" rx="6" fill="#fbf9f4"/>
${t(W / 2, 74, "BAYSIDE GRILL", 34, "middle", 'font-weight="700" style="letter-spacing:6px"')}
${t(W / 2, 106, "41 WATER ST  NEW YORK NY", 14, "middle")}
${t(40, 150, "TABLE 12   GUESTS 2", 15)}${t(W - 40, 150, "SERVER: DANA", 15, "end")}
${t(40, 172, new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit" }) + "  7:48 PM", 15)}
${dash(190)}
${DINNER.items.map((it, i) => `${t(40, y(i), CODES[i])}${t(W - 40, y(i), it.price.toFixed(2), 17, "end")}`).join("\n")}
${dash(after)}
${t(40, after + 34, "SUBTOTAL")}${t(W - 40, after + 34, SUB.toFixed(2), 17, "end")}
${t(40, after + 60, "TAX 8.875%")}${t(W - 40, after + 60, TAX.toFixed(2), 17, "end")}
${t(40, after + 86, "TIP")}${t(W - 40, after + 86, TIP.toFixed(2), 17, "end")}
${t(40, after + 124, "TOTAL", 22, "start", 'font-weight="700"')}${t(W - 40, after + 124, (SUB + TAX + TIP).toFixed(2), 22, "end", 'font-weight="700"')}
${t(W / 2, after + 176, "THANK YOU!", 15, "middle", 'fill="#777"')}
</svg>`;
}
