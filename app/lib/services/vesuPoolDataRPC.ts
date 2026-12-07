// Vesu Pool Data Fetcher using Raw JSON-RPC Calls (bypasses starknet.js entirely)
import { hash, num } from "starknet";
import { VESU_CONTRACTS, VESU_VTOKENS, VESU_LENDING_POOLS } from "./vesu";

const VESU_API_BASE_URL = "https://api.vesu.xyz";

interface PoolStats {
  apy: string;
  supplyAPY: string;
  borrowAPY: string;
  tvl: string;
  utilization: string;
  totalSupply: string;
  totalBorrow: string;
  /** Numeric forms for calculations. null = unknown. */
  apyPct: number | null;
  tvlUsd: number | null;
  priceUsd: number | null;
}

interface BigIntValue {
  value: string;
  decimals: number;
}

interface VesuMarketStats {
  totalSupplied?: BigIntValue;
  totalDebt?: BigIntValue;
  currentUtilization?: BigIntValue;
  supplyApy?: BigIntValue;
  btcFiSupplyApr?: BigIntValue | null;
  borrowApr?: BigIntValue;
}

interface VesuMarket {
  pool?: { id?: string };
  vToken?: { address?: string };
  usdPrice?: BigIntValue | null;
  stats?: VesuMarketStats;
}

function normalizeAddress(address: string): string {
  const withoutPrefix = address.toLowerCase().replace(/^0x/, "");
  const trimmed = withoutPrefix.replace(/^0+/, "");
  return `0x${trimmed || "0"}`;
}

function makeMarketKey(poolAddress: string, vTokenAddress: string): string {
  return `${normalizeAddress(poolAddress)}|${normalizeAddress(vTokenAddress)}`;
}

function parseBigIntValue(value?: BigIntValue | null): number | null {
  if (!value?.value) return null;
  const n = Number(value.value) / Math.pow(10, value.decimals);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function fetchVesuMarkets(): Promise<Map<string, VesuMarket>> {
  try {
    const response = await fetch(`${VESU_API_BASE_URL}/markets`);
    if (!response.ok) {
      throw new Error(`Vesu API returned ${response.status}`);
    }
    const payload = await response.json();
    const markets: VesuMarket[] = Array.isArray(payload?.data) ? payload.data : [];
    const byKey = new Map<string, VesuMarket>();

    for (const market of markets) {
      const poolId = market.pool?.id;
      const vTokenAddress = market.vToken?.address;
      if (!poolId || !vTokenAddress) continue;
      byKey.set(makeMarketKey(poolId, vTokenAddress), market);
    }

    return byKey;
  } catch (error) {
    console.error("Failed to fetch Vesu markets API:", error);
    return new Map();
  }
}

/**
 * Fetch total assets from vToken using backend proxy (bypasses CORS)
 */
async function fetchTotalAssets(
  rpcUrl: string,
  vTokenAddress: string
): Promise<bigint | null> {
  try {
    const selector = hash.getSelectorFromName("total_assets");
    
    const response = await fetch("/api/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rpcUrl,
        payload: {
          jsonrpc: "2.0",
          method: "starknet_call",
          params: {
            request: {
              contract_address: vTokenAddress,
              entry_point_selector: num.toHex(selector),
              calldata: []
            },
            block_id: "latest"
          },
          id: 1
        }
      })
    });

    const data = await response.json();
    
    if (data.error) {
      console.error("RPC error fetching total_assets:", data.error);
      return null;
    }
    
    const result = data.result;
    
    if (Array.isArray(result) && result.length >= 2) {
      const low = BigInt(result[0]);
      const high = BigInt(result[1]);
      return low + (high << 128n);
    }
    
    if (Array.isArray(result) && result.length === 1) {
      return BigInt(result[0]);
    }
    
    console.warn("Unexpected total_assets format:", result);
    return null;
  } catch (error) {
    console.error("Error fetching total_assets:", error);
    return null;
  }
}

/**
 * Format a USD amount
 */
function formatUsd(amount: number): string {
  if (amount >= 1000000) {
    return `$${(amount / 1000000).toFixed(2)}M`;
  } else if (amount >= 1000) {
    return `$${(amount / 1000).toFixed(2)}K`;
  } else {
    return `$${amount.toFixed(2)}`;
  }
}

const UNKNOWN = "\u2014";
const percent = (v: number | null) => (v === null ? UNKNOWN : `${v.toFixed(2)}%`);

/**
 * Build display stats from the vault's on-chain assets and the Vesu API.
 * Anything that could not be read is shown as unknown, never estimated.
 */
export function toPoolStats(
  totalAssets: bigint | null,
  decimals: number,
  symbol: string,
  liveMarket?: VesuMarket
): PoolStats {
  const scale = (v?: BigIntValue | null) => {
    const n = parseBigIntValue(v);
    return n === null ? null : n * 100;
  };
  const supplyApy = scale(liveMarket?.stats?.supplyApy);
  const borrowApr = scale(liveMarket?.stats?.borrowApr);
  const utilization = scale(liveMarket?.stats?.currentUtilization);
  const price = parseBigIntValue(liveMarket?.usdPrice);

  const amount = totalAssets === null ? null : Number(totalAssets) / Math.pow(10, decimals);
  const tvlUsd = amount === null || price === null ? null : amount * price;
  // Without a price, name the token rather than put a "$" on a token amount.
  const tvl =
    tvlUsd !== null ? formatUsd(tvlUsd) : amount !== null ? `${amount.toFixed(4)} ${symbol}` : UNKNOWN;

  return {
    apy: percent(supplyApy),
    supplyAPY: percent(supplyApy),
    borrowAPY: percent(borrowApr),
    tvl,
    utilization: percent(utilization),
    totalSupply: amount === null ? UNKNOWN : amount.toFixed(4),
    totalBorrow:
      amount === null || utilization === null ? UNKNOWN : ((amount * utilization) / 100).toFixed(4),
    apyPct: supplyApy,
    tvlUsd,
    priceUsd: price,
  };
}

/**
 * Fetch all pool data using RPC plus rates from the Vesu API
 */
export async function fetchAllPoolsViaRPC(rpcUrl: string) {
  const liveMarketsByKey = await fetchVesuMarkets();
  const pools = [
    {
      id: "re7-xbtc-tbtc",
      poolAddress: VESU_CONTRACTS.RE7_XBTC,
      vTokenAddress: VESU_VTOKENS.TBTC_XBTC,
      assetAddress: "0x04daa17763b286d1e59b97c283c0b8c949994c361e426a28f743c67bdfe9a32f", // tBTC
      decimals: 18,
    },
    {
      id: "re7-xbtc-lbtc",
      poolAddress: VESU_CONTRACTS.RE7_XBTC,
      vTokenAddress: VESU_VTOKENS.LBTC_XBTC,
      assetAddress: "0x036834a40984312f7f7de8d31e3f6305b325389eaeea5b1c0664b2fb936461a4", // LBTC
      decimals: 8,
    },
    {
      id: "re7-xbtc-solvbtc",
      poolAddress: VESU_CONTRACTS.RE7_XBTC,
      vTokenAddress: VESU_VTOKENS.SOLVBTC_XBTC,
      assetAddress: "0x0593e034dda23eea82d2ba9a30960ed42cf4a01502cc2351dc9b9881f9931a68", // SolvBTC
      decimals: 18,
    },
    {
      id: "re7-usdc-core",
      poolAddress: VESU_CONTRACTS.RE7_USDC_CORE,
      vTokenAddress: VESU_VTOKENS.USDC_CORE,
      assetAddress: "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8", // USDC
      decimals: 6,
    },
    {
      id: "re7-wbtc-core",
      poolAddress: VESU_CONTRACTS.RE7_USDC_CORE,
      vTokenAddress: VESU_VTOKENS.WBTC_CORE,
      assetAddress: "0x03Fe2b97C1Fd336E750087D68B9b867997Fd64a2661fF3ca5A7C771641e8e7AC", // WBTC
      decimals: 8,
    },
    {
      id: "re7-usdc-prime",
      poolAddress: VESU_CONTRACTS.RE7_USDC_PRIME,
      vTokenAddress: VESU_VTOKENS.USDC_PRIME,
      assetAddress: "0x03Fe2b97C1Fd336E750087D68B9b867997Fd64a2661fF3ca5A7C771641e8e7AC", // WBTC
      decimals: 8,
    },
    {
      id: "re7-usdc-stable",
      poolAddress: VESU_CONTRACTS.RE7_USDC_STABLE_CORE,
      vTokenAddress: VESU_VTOKENS.USDC_STABLE_CORE,
      assetAddress: "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8", // USDC
      decimals: 6,
    },
  ];

  return Promise.all(
    pools.map(async (pool) => {
      const venue = VESU_LENDING_POOLS.find(
        (v) => normalizeAddress(v.vTokenAddress) === normalizeAddress(pool.vTokenAddress)
      );
      return {
        ...pool,
        ...toPoolStats(
          await fetchTotalAssets(rpcUrl, pool.vTokenAddress),
          pool.decimals,
          venue?.asset ?? "",
          liveMarketsByKey.get(makeMarketKey(pool.poolAddress, pool.vTokenAddress))
        ),
      };
    })
  );
}
