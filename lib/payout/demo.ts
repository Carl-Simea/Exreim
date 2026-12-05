// DEMO_MODE=true: every external call agent C makes (Twilio, Stripe, Coinbase CDP, Monk, and the
// Gemini explainer on the charge path) returns an instant, realistic mock. Bad venue wifi can't
// stall or break the live demo. Mongo is still real: the ledger, history and timings are all
// genuine, only the outbound network hops are skipped.
//
// Texts still land in the `messages` collection, so the dashboard's phone view shows them.

export const isDemo = () => /^(1|true|yes|on)$/i.test(process.env.DEMO_MODE ?? "");

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const HEX = "0123456789abcdef";
const rand = (alphabet: string, n: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => alphabet[b % alphabet.length]).join("");

/** ids shaped like the real thing, so screenshots and the ledger look right */
export const demoIds = {
  twilioSid: () => `SM${rand(HEX, 32)}`,
  stripePaymentIntent: () => `pi_3${rand(ALNUM, 23)}`,
  baseTxHash: () => `0x${rand(HEX, 64)}`,
};
