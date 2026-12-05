// Optional USDC rail on Base Sepolia (testnet) via the Coinbase CDP SDK.
// Off unless CDP keys are set AND the employee opted in (payoutRail: "usdc" + walletAddress)
// or PAYOUT_RAIL=usdc with USDC_RECIPIENT. Stripe stays the default.
//
// Needs `@coinbase/cdp-sdk` in package.json (agent A owns that file). It's imported
// dynamically so the app still builds without it.
import type { RailResult } from "./stripe";
import { demoIds, isDemo } from "./demo";

export const USDC_NETWORK = "base-sepolia" as const;
const TREASURY_ACCOUNT = process.env.CDP_ACCOUNT_NAME || "reimburse-treasury";

type CdpAccount = {
  address: string;
  transfer(o: { to: string; amount: bigint; token: "usdc"; network: typeof USDC_NETWORK }): Promise<{ transactionHash: string }>;
};
type CdpLike = { evm: { getOrCreateAccount(o: { name: string }): Promise<CdpAccount> } };

let client: Promise<CdpLike> | null = null;
let override: CdpLike | null = null;

/** tests: swap in a fake CDP client. pass null to restore. */
export function setCdpClient(c: CdpLike | null) {
  override = c;
}

export const cdpConfigured = () =>
  !!override ||
  !!(process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET && process.env.CDP_WALLET_SECRET);

async function getCdp(): Promise<CdpLike> {
  if (override) return override;
  client ??= (async () => {
    const pkg = "@coinbase/cdp-sdk"; // variable so bundlers don't require it at build time
    const mod = (await import(/* webpackIgnore: true */ pkg)) as {
      CdpClient: new (o: { apiKeyId?: string; apiKeySecret?: string; walletSecret?: string }) => CdpLike;
    };
    return new mod.CdpClient({
      apiKeyId: process.env.CDP_API_KEY_ID,
      apiKeySecret: process.env.CDP_API_KEY_SECRET,
      walletSecret: process.env.CDP_WALLET_SECRET,
    });
  })();
  return client;
}

export const isEvmAddress = (a: unknown): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);

/** USDC has 6 decimals: $12.34 -> 12340000n */
export const toUsdcUnits = (usd: number) => BigInt(Math.round(usd * 100)) * BigInt(10_000);

/** Which address (if any) this employee should get USDC at. */
export function usdcRecipient(employee: { payoutRail?: unknown; walletAddress?: unknown } | null): string | null {
  if (!cdpConfigured()) return null;
  if (employee?.payoutRail === "usdc" && isEvmAddress(employee.walletAddress)) return employee.walletAddress;
  if (process.env.PAYOUT_RAIL === "usdc") {
    if (isEvmAddress(employee?.walletAddress)) return employee.walletAddress as string;
    if (isEvmAddress(process.env.USDC_RECIPIENT)) return process.env.USDC_RECIPIENT;
  }
  return null;
}

export async function payWithUsdc(p: { to: string; amount: number }): Promise<RailResult> {
  if (!isEvmAddress(p.to)) throw new Error(`bad USDC recipient: ${p.to}`);
  if (isDemo() && !override) {
    const hash = demoIds.baseTxHash();
    return { externalId: hash, link: `https://sepolia.basescan.org/tx/${hash}` };
  }
  const cdp = await getCdp();
  const treasury = await cdp.evm.getOrCreateAccount({ name: TREASURY_ACCOUNT });
  const { transactionHash } = await treasury.transfer({
    to: p.to,
    amount: toUsdcUnits(p.amount),
    token: "usdc",
    network: USDC_NETWORK,
  });
  return { externalId: transactionHash, link: `https://sepolia.basescan.org/tx/${transactionHash}` };
}
