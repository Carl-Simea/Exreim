import Stripe from "stripe";
import { getDb } from "@/lib/db";

// Hard limits. These live in code on purpose: no env var or DB row can raise them.
export const AUTO_PAY_LIMIT = 100; // auto-pay only when amount < $100
export const DAILY_CAP = 400; // max auto-paid per employee in any rolling 24h window
const DAY_MS = 24 * 60 * 60 * 1000;

export type PayoutStatus = "paid" | "needs_approval";

export type PayoutResult = {
  id: string;
  status: PayoutStatus;
  amount: number;
  link?: string;
  reason?: string;
  mocked: boolean;
};

export type PayoutDoc = {
  id: string;
  employeeId: string;
  transactionId?: string;
  amount: number;
  status: "pending" | PayoutStatus | "failed" | "rejected";
  approvedBy?: string;
  decidedAt?: string;
  stripeId?: string;
  link?: string;
  reason?: string;
  mocked: boolean;
  createdAt: string;
};

export async function payoutsCollection() {
  return (await getDb()).collection<PayoutDoc>("payouts");
}

const KEY = process.env.STRIPE_SECRET_KEY;
export const payoutIsMocked = !KEY;

let stripe: Stripe | null = null;
function getStripe(): Stripe {
  if (!KEY) throw new Error("STRIPE_SECRET_KEY missing");
  // Never move real money from this app.
  if (!KEY.startsWith("sk_test_") && !KEY.startsWith("rk_test_")) {
    throw new Error("STRIPE_SECRET_KEY must be a test-mode key (sk_test_...)");
  }
  if (!stripe) stripe = new Stripe(KEY);
  return stripe;
}

const toCents = (usd: number) => Math.round(usd * 100);

function newId() {
  return `po_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

/**
 * Move test-mode money to the employee.
 * - STRIPE_PAYOUT_DESTINATION=acct_... set: a real Connect transfer to that account.
 * - otherwise: a confirmed PaymentIntent on a test card, so the money shows up in the
 *   test dashboard and the employee gets a Stripe-hosted receipt link.
 */
export async function sendStripe(payoutId: string, employeeId: string, amount: number, transactionId?: string) {
  const s = getStripe();
  const metadata = { payoutId, employeeId, transactionId: transactionId ?? "", kind: "reimbursement" };
  const destination = process.env.STRIPE_PAYOUT_DESTINATION;

  if (destination) {
    const tr = await s.transfers.create(
      { amount: toCents(amount), currency: "usd", destination, metadata },
      { idempotencyKey: payoutId },
    );
    return { stripeId: tr.id, link: `https://dashboard.stripe.com/test/transfers/${tr.id}` };
  }

  const pi = await s.paymentIntents.create(
    {
      amount: toCents(amount),
      currency: "usd",
      payment_method: "pm_card_visa",
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      confirm: true,
      description: `Reimbursement for ${employeeId}`,
      metadata,
      expand: ["latest_charge"],
    },
    { idempotencyKey: payoutId },
  );
  const charge = pi.latest_charge as Stripe.Charge | null;
  return {
    stripeId: pi.id,
    link: charge?.receipt_url ?? `https://dashboard.stripe.com/test/payments/${pi.id}`,
  };
}

/**
 * Pay an employee back. Pays instantly only if amount < $100 AND it keeps them under
 * $400 in the last 24h; anything else comes back as needs_approval (no money moves).
 */
export async function payout(
  employeeId: string,
  amount: number,
  opts: { transactionId?: string } = {},
): Promise<PayoutResult> {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error(`invalid payout amount: ${amount}`);
  amount = toCents(amount) / 100;

  const col = await payoutsCollection();
  const id = newId();
  const mocked = payoutIsMocked;
  const base = { id, employeeId, transactionId: opts.transactionId, amount, mocked };

  const hold = async (reason: string): Promise<PayoutResult> => {
    await col.updateOne(
      { id },
      { $set: { ...base, status: "needs_approval", reason }, $setOnInsert: { createdAt: new Date().toISOString() } },
      { upsert: true },
    );
    return { id, status: "needs_approval", amount, reason, mocked };
  };

  if (amount >= AUTO_PAY_LIMIT) {
    return hold(`$${amount.toFixed(2)} is over the $${AUTO_PAY_LIMIT} auto-pay limit`);
  }

  // Reserve first, then count, so two payouts racing can't both slip under the cap.
  await col.insertOne({ ...base, status: "pending", createdAt: new Date().toISOString() });
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const [agg] = await col
    .aggregate<{ total: number }>([
      { $match: { employeeId, status: { $in: ["pending", "paid"] }, createdAt: { $gte: since } } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ])
    .toArray();
  const total = agg?.total ?? amount;
  if (total > DAILY_CAP) {
    return hold(`would put ${employeeId} at $${total.toFixed(2)} today, over the $${DAILY_CAP} daily cap`);
  }

  try {
    let stripeId: string;
    let link: string | undefined;
    if (mocked) {
      stripeId = `mock_${id}`;
      console.log(`[payout:mock] ${employeeId} <- $${amount.toFixed(2)} (${id})`);
    } else {
      ({ stripeId, link } = await sendStripe(id, employeeId, amount, opts.transactionId));
    }
    await col.updateOne({ id }, { $set: { status: "paid", stripeId, link } });
    return { id, status: "paid", amount, link, mocked };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await col.updateOne({ id }, { $set: { status: "failed", reason } });
    throw err;
  }
}
