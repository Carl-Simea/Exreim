// Gemini receipt vision: boxes are validated by code, verdicts come from the engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES as R } from "../defaults";
import { evaluate } from "../engine";
import { VisionReceipt, parseReceipt } from "../receipt";
import { SAMPLE_RECEIPT, sampleReceiptSvg } from "../receipt-sample";
import { chargeLevelCuts, itemVerdicts } from "../verdicts";

test("vision: box_2d is mapped to box, bad boxes are dropped not fatal", () => {
  const r = VisionReceipt.parse({
    merchant: "CVS",
    total: 30,
    items: [
      { name: "Charmin", price: 14.2, purpose: "work", box_2d: [100, 40, 140, 960] },
      { name: "Shampoo", price: 6.49, purpose: "personal", box_2d: [140, 40, 120, 960] }, // ymax < ymin
      { name: "Paper", price: 10.99, box_2d: [1, 2, 3] }, // wrong length
      { name: "Gum", price: 1.5, quantity: 0, purpose: "maybe", box_2d: [0, 0, 1200, 10] }, // junk fields
    ],
  });
  assert.deepEqual(r.items[0].box, [100, 40, 140, 960]);
  assert.equal(r.items[1].box, undefined);
  assert.equal(r.items[2].box, undefined);
  assert.equal(r.items[3].quantity, 1);
  assert.equal(r.items[3].purpose, undefined);
  assert.equal(r.items[3].box, undefined);
  assert.equal("box_2d" in r.items[0], false);
});

test("vision: a line without a price fails validation (the LLM never invents money)", () => {
  assert.equal(VisionReceipt.safeParse({ merchant: "X", items: [{ name: "Thing" }] }).success, false);
});

test("sample receipt: boxes are inside the image and don't overlap", () => {
  const boxes = SAMPLE_RECEIPT.items.map((i) => i.box!);
  assert.equal(boxes.length, 5);
  for (const [y0, x0, y1, x1] of boxes) assert.ok(y0 >= 0 && x0 >= 0 && y1 <= 1000 && x1 <= 1000 && y1 > y0 && x1 > x0);
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i][0] >= boxes[i - 1][2]);
  assert.match(sampleReceiptSvg(), /^<svg[\s\S]*Corner Pharmacy[\s\S]*<\/svg>$/);
});

test("sample receipt: green for office lines, red for shampoo and cigarettes, reason attached", () => {
  const amount = SAMPLE_RECEIPT.total!;
  const result = evaluate({ amount, merchant: "Corner Pharmacy", category: "" }, SAMPLE_RECEIPT.items, R, { hasReceipt: true });
  const v = itemVerdicts(SAMPLE_RECEIPT.items, result);
  assert.deepEqual(v.map((x) => x.verdict), ["approved", "approved", "approved", "excluded", "excluded"]);
  assert.equal(v[3].kind, "personal");
  assert.equal(v[4].kind, "banned");
  assert.match(v[4].reason, /tobacco/);
  assert.deepEqual(v[0].box, SAMPLE_RECEIPT.items[0].box);
  // work lines plus their share of tax: (14.20 + 10.99 + 8.99) × 56.87 / 53.52
  assert.equal(result.approvedAmount, 36.32);
  assert.deepEqual(chargeLevelCuts(SAMPLE_RECEIPT.items, result), []);
});

test("verdicts: a held charge marks every line held, caps show as charge-level cuts", () => {
  const items = [{ name: "Printer", quantity: 1, price: 140 }];
  const capped = evaluate({ amount: 140, merchant: "Staples", category: "office_supplies" }, items, R, { hasReceipt: true });
  assert.equal(itemVerdicts(items, capped)[0].verdict, "approved");
  assert.equal(chargeLevelCuts(items, capped)[0].amount, 40);
  const held = evaluate({ amount: 140, merchant: "Staples", category: "office_supplies", timestamp: "2026-12-05T18:00:00.000Z" }, items, R, { hasReceipt: true });
  assert.equal(itemVerdicts(items, held)[0].verdict, "held");
});

test("no Gemini key: parseReceipt returns the mock, marked as such", async () => {
  delete process.env.GEMINI_API_KEY;
  const r = await parseReceipt(new Uint8Array([1, 2, 3]));
  assert.ok(r.ok && r.source === "mock");
});

test("sample receipt SVG is well-formed (no duplicate attributes)", () => {
  for (const tag of sampleReceiptSvg().match(/<[a-zA-Z][^>]*>/g) ?? []) {
    const names = [...tag.matchAll(/\s([a-zA-Z:-]+)=/g)].map((m) => m[1]);
    assert.equal(new Set(names).size, names.length, tag.slice(0, 80));
  }
});
