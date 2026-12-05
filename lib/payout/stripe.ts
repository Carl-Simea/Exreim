import Stripe from "stripe";
import { demoIds, isDemo } from "./demo";

export type RailResult = { externalId: string; link?: string };

type StripeLike = Pick<Stripe, "paymentIntents" | "transfers">;

let client: StripeLike | null = null;
let override: StripeLike | null = null;

/** tests: swap in a fake Stripe client. pass null to restore. */
export function setStripeClient(c: StripeLike | null) {
  override = c;
}

export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY || !!override || isDemo();

function getStripe(): StripeLike {
  if (override) return override;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY missing");
  // Never move real money from this app.
  if (!/^(sk|rk)_test_/.test(key)) throw new Error("STRIPE_SECRET_KEY must be a test-mode key (sk_test_...)");
  // retries are safe: every create carries an idempotency key
  client ??= new Stripe(key, { maxNetworkRetries: 2, timeout: 15_000 });
  return client;
}

const toCents = (usd: number) => Math.round(usd * 100);

/**
 * Test-mode money to the employee. `idempotencyKey` is the ledger row id, so a retry of the
 * same row can never create a second Stripe object.
 * - STRIPE_PAYOUT_DESTINATION=acct_... set: Connect transfer to that account.
 * - otherwise: confirmed PaymentIntent on a test card; the employee gets Stripe's receipt link.
 */
export async function payWithStripe(p: {
  idempotencyKey: string;
  employeeId: string;
  amount: number;
  transactionId?: string;
}): Promise<RailResult> {
  if (isDemo() && !override) {
    const id = demoIds.stripePaymentIntent();
    return { externalId: id, link: `https://dashboard.stripe.com/test/payments/${id}` };
  }
  const s = getStripe();
  const metadata = {
    payoutId: p.idempotencyKey,
    employeeId: p.employeeId,
    transactionId: p.transactionId ?? "",
    kind: "reimbursement",
  };
  const destination = process.env.STRIPE_PAYOUT_DESTINATION;

  if (destination) {
    const tr = await s.transfers.create(
      { amount: toCents(p.amount), currency: "usd", destination, metadata },
      { idempotencyKey: p.idempotencyKey },
    );
    return { externalId: tr.id, link: `https://dashboard.stripe.com/test/transfers/${tr.id}` };
  }

  const pi = await s.paymentIntents.create(
    {
      amount: toCents(p.amount),
      currency: "usd",
      payment_method: "pm_card_visa",
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      confirm: true,
      description: `Reimbursement for ${p.employeeId}`,
      metadata,
      expand: ["latest_charge"],
    },
    { idempotencyKey: p.idempotencyKey },
  );
  const charge = pi.latest_charge as Stripe.Charge | null;
  return { externalId: pi.id, link: charge?.receipt_url ?? `https://dashboard.stripe.com/test/payments/${pi.id}` };
}
