// Reads receipt line items. A mixed Amazon/Target/CVS basket is work or personal by what's in it,
// not by the store. Keyword lists only; the item names come from the email receipt, never from a label.

export type LineItem = { name: string; price?: number; quantity?: number };

const WORK_ITEMS =
  /\b(printer|toner|ink cartridge|paper,? \d|copy paper|ream|whiteboard|dry.?erase|markers?|pens?\b|sticky notes|post-it|notebooks?|legal pads?|binders?|folders?|staples\b|stapler|envelopes?|postage|label maker|labels\b|laptop stand|monitor|usb|hdmi|adapter|dongle|cables?|keyboard|mouse|webcam|headset|docking|dock\b|charger|extension cord|power strip|ethernet|router|\(office\)|office)\b/i;
const PERSONAL_ITEMS =
  /\b(dog|cat|pet|treats|kindle|novel|board game|toy|lego|puzzle|shampoo|conditioner|body wash|lotion|makeup|mascara|lipstick|socks|shoes|shirt|dress|jeans|leggings|phone case|ibuprofen|tylenol|advil|vitamins?|supplements?|diapers?|baby|wine|beer|candy|snacks?|video game|headphones for|gift card)\b/i;

export type ItemRead = { workShare: number; work: string[]; personal: string[] };

/** Share of the classified spend that is work. null when no item could be classified. */
export function readItems(items: LineItem[] | undefined): ItemRead | null {
  if (!items?.length) return null;
  let w = 0;
  let p = 0;
  const work: string[] = [];
  const personal: string[] = [];
  for (const it of items) {
    const cost = (it.price ?? 1) * (it.quantity ?? 1);
    // personal wins ties ("dog treats" shouldn't match "office" twice over)
    if (PERSONAL_ITEMS.test(it.name)) {
      p += cost;
      if (!personal.includes(it.name)) personal.push(it.name);
    } else if (WORK_ITEMS.test(it.name)) {
      w += cost;
      if (!work.includes(it.name)) work.push(it.name);
    }
  }
  if (w + p === 0) return null;
  return { workShare: w / (w + p), work, personal };
}

export function listItems(names: string[], max = 2): string {
  const xs = names.slice(0, max).map((n) => n.replace(/\s*\(office\)/i, "").replace(/,.*$/, "").toLowerCase());
  return xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "";
}
