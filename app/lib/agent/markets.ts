// Live market data for the app's Vesu venues. Unknown values stay null:
// agents act on these numbers, so nothing here is estimated or hard-coded.
import { VESU_LENDING_POOLS } from "~/lib/services/vesu";
import { riskFlags } from "./policy";
import type { Market } from "./types";

const VESU_MARKETS_URL = "https://api.vesu.xyz/markets";
const CACHE_MS = 60_000;

interface Scaled {
  value: string;
  decimals: number;
}

export interface VesuApiMarket {
  pool?: { id?: string; isDeprecated?: boolean };
  vToken?: { address?: string };
  address?: string;
  usdPrice?: Scaled | null;
  stats?: {
    supplyApy?: Scaled | null;
    currentUtilization?: Scaled | null;
    totalSupplied?: Scaled | null;
  };
}

export function sameAddress(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

function num(v?: Scaled | null): number | null {
  if (!v || v.value === undefined || v.value === null) return null;
  const n = Number(v.value) / 10 ** v.decimals;
  return Number.isFinite(n) ? n : null;
}

const times = (a: number | null, b: number | null) => (a === null || b === null ? null : a * b);

export function toMarkets(api: VesuApiMarket[]): Market[] {
  return VESU_LENDING_POOLS.map((venue) => {
    const live = api.find(
      (m) =>
        sameAddress(m.pool?.id ?? "", venue.poolAddress) &&
        sameAddress(m.vToken?.address ?? "", venue.vTokenAddress) &&
        // The deposit approves this token, so the API must agree on it.
        sameAddress(m.address ?? "", venue.assetAddress)
    );
    const price = num(live?.usdPrice);
    const base = {
      id: venue.id,
      name: venue.name,
      protocol: "vesu" as const,
      poolAddress: venue.poolAddress,
      vaultAddress: venue.vTokenAddress,
      asset: { symbol: venue.asset, address: venue.assetAddress, decimals: venue.decimals },
      supplyApyPct: times(num(live?.stats?.supplyApy), 100),
      utilizationPct: times(num(live?.stats?.currentUtilization), 100),
      suppliedUsd: times(num(live?.stats?.totalSupplied), price),
      assetPriceUsd: price,
      deprecated: live?.pool?.isDeprecated ?? false,
    };
    return { ...base, riskFlags: riskFlags(base) };
  });
}

let cache: { at: number; markets: Market[] } | null = null;

/**
 * If the API is down, the venues are still returned with no figures: that fails
 * every deposit rule, while withdrawals and position reads (which need only the
 * addresses) keep working. Old data is never reused for decisions.
 */
async function fetchMarkets(): Promise<Market[]> {
  const res = await fetch(VESU_MARKETS_URL, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Vesu API returned ${res.status}`);
  const payload = (await res.json()) as { data?: VesuApiMarket[] };
  if (!Array.isArray(payload.data)) throw new Error("Vesu API returned an unexpected shape");
  return toMarkets(payload.data);
}

export async function getMarkets(): Promise<Market[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.markets;
  // One retry: a request from a newly started server sometimes fails.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      cache = { at: Date.now(), markets: await fetchMarkets() };
      return cache.markets;
    } catch (error) {
      console.error(`Vesu market data unavailable (attempt ${attempt}):`, error);
    }
  }
  return toMarkets([]);
}
