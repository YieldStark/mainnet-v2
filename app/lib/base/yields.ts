// What each listed vault has actually paid, read from the chain: the growth of
// its share price. That is after fees and leaves out token rewards, which do
// not add to a depositor's position.
import { createPublicClient, erc4626Abi, fallback, http } from "viem";
import { base } from "viem/chains";
import { BASE_VAULTS, RPC_URLS } from "./config";

export interface VaultYield {
  /** The last week, annualised, as a fraction. Null when unknown. */
  apy: number | null;
  /** Total deposits, in the vault's own asset. Null when unknown. */
  tvl: number | null;
}

const WINDOW_SECONDS = 7 * 86_400;
const YEAR_SECONDS = 365 * 86_400;
const SAMPLE_BLOCKS = 100_000n;
const ONE_SHARE = 10n ** 18n;
const CACHE_MS = 10 * 60_000;
let cache: { at: number; yields: Record<string, VaultYield> } | null = null;

export function annualise(now: bigint, then: bigint, seconds: number): number | null {
  if (then <= 0n || now <= 0n || seconds < 86_400) return null;
  const growth = Number((now * 10n ** 18n) / then) / 1e18;
  return growth ** (YEAR_SECONDS / seconds) - 1;
}

export async function getBaseYields(): Promise<Record<string, VaultYield>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.yields;
  const client = createPublicClient({ chain: base, transport: fallback(RPC_URLS.map((url) => http(url))) });

  // Measure the block time instead of assuming it: Base has changed it before.
  const head = await client.getBlock();
  const sample = await client.getBlock({ blockNumber: head.number - SAMPLE_BLOCKS });
  const perBlock = Number(head.timestamp - sample.timestamp) / Number(SAMPLE_BLOCKS);
  if (!(perBlock > 0)) throw new Error("Could not measure the block time");
  const past = await client.getBlock({
    blockNumber: head.number - BigInt(Math.round(WINDOW_SECONDS / perBlock)),
  });
  const seconds = Number(head.timestamp - past.timestamp);

  const yields: Record<string, VaultYield> = {};
  for (const vault of BASE_VAULTS) {
    const contract = { address: vault.address, abi: erc4626Abi } as const;
    const price = (blockNumber: bigint) =>
      client.readContract({ ...contract, functionName: "convertToAssets", args: [ONE_SHARE], blockNumber });
    const [apy, tvl] = await Promise.all([
      Promise.all([price(head.number), price(past.number)])
        .then(([now, then]) => annualise(now, then, seconds))
        .catch(() => null),
      client
        .readContract({ ...contract, functionName: "totalAssets" })
        .then((raw) => Number(raw) / 10 ** vault.asset.decimals)
        .catch(() => null),
    ]);
    yields[vault.id] = { apy, tvl };
  }
  // A total failure is not worth remembering for ten minutes.
  if (Object.values(yields).some((y) => y.apy !== null)) cache = { at: Date.now(), yields };
  return yields;
}
