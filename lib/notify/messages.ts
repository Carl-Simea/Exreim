// Every text the employee or manager can get, in one place.

export type ExcludedLine = { item: string; reason: string; amount?: number; kind?: string };

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** $1,234.56, always */
export const usd = (n: number) => USD.format(n);

export function firstName(name: string | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] || "An employee";
}

function plural(word: string, n: number): string {
  if (n === 1 || /s$/i.test(word)) return word;
  if (/(ch|sh|x|z)$/i.test(word)) return `${word}es`;
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

/**
 * Turn policy exclusions into a short human phrase.
 * [{item:"2× Beer"}] -> "2 beers excluded"
 * [{item:"$12.00 over limit", reason:"meals capped at $75.00/day"}] -> "meals capped at $75.00/day"
 */
export function describeExclusions(excluded: ExcludedLine[]): string {
  const parts = excluded.map((e) => {
    // caps and whole-charge rules (weekend, banned merchant/category) read best as the rule itself
    if (e.kind && e.kind !== "banned" && e.kind !== "personal") return e.reason;
    if (/over limit$/i.test(e.item)) return e.reason;
    const m = e.item.match(/^(\d+)\s*[×x]\s+(.+)$/);
    if (m) {
      const n = Number(m[1]);
      return `${n} ${plural(m[2].toLowerCase(), n)} excluded`;
    }
    return `${e.item.toLowerCase()} excluded`;
  });
  return parts.join(", ");
}

export const texts = {
  workCheck: (amount: number, merchant: string) =>
    `You spent ${usd(amount)} at ${merchant}. Work expense? Reply Y or N`,

  askReceipt: (amount: number, merchant: string) =>
    `Got it. Snap a photo of the receipt for ${usd(amount)} at ${merchant} and text it here.`,

  stillNeedReceipt: (amount: number, merchant: string) =>
    `Still need the receipt for ${usd(amount)} at ${merchant}. Text a photo of it here.`,

  unreadableReceipt: () => `Couldn't read that receipt. Try another photo, flat and in good light.`,

  receiptMismatch: (receiptTotal: number, amount: number, merchant: string) =>
    `That receipt says ${usd(receiptTotal)} but the charge at ${merchant} was ${usd(amount)}. Send the matching receipt.`,

  noReceiptNeeded: () => `Thanks, but there's no receipt waiting on you right now.`,

  paidFull: (amount: number, merchant: string, link?: string) =>
    `Paid back ${usd(amount)} for ${merchant}.${link ? ` ${link}` : ""}`,

  paidPartial: (paid: number, total: number, excluded: ExcludedLine[], link?: string) =>
    `Paid back ${usd(paid)} of ${usd(total)}, ${describeExclusions(excluded)}.${link ? ` ${link}` : ""}`,

  notCovered: (amount: number, merchant: string, excluded: ExcludedLine[]) =>
    `${usd(amount)} at ${merchant} isn't covered by policy${excluded.length ? `: ${describeExclusions(excluded)}` : ""}.`,

  needsManager: (amount: number, merchant: string) =>
    `${usd(amount)} at ${merchant} needs your manager's OK. We'll text you as soon as it's decided.`,

  managerRequest: (employeeName: string, amount: number, category: string) =>
    `${firstName(employeeName)} requests ${usd(amount)} ${category.toLowerCase()}, approve? Y/N`,

  managerConfirmApproved: (employeeName: string, amount: number) =>
    `Approved. ${firstName(employeeName)} is getting ${usd(amount)}.`,

  managerConfirmDeclined: (employeeName: string, amount: number) =>
    `Declined ${usd(amount)} for ${firstName(employeeName)}.`,

  declinedByManager: (amount: number, merchant: string) =>
    `Your manager declined ${usd(amount)} at ${merchant}.`,

  markedPersonal: (amount: number, merchant: string) =>
    `Got it, marked ${usd(amount)} at ${merchant} as personal. Nothing to pay back.`,

  replyYN: () => `Reply Y if it was a work expense or N if it was personal.`,

  nothingPending: () => `Nothing waiting on you right now.`,

  payoutFailed: (amount: number, merchant: string) =>
    `Something went wrong sending ${usd(amount)} for ${merchant}. We're on it and won't double pay.`,
};
