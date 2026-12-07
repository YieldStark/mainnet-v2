import { WBTC_ADDRESS, USDC_ADDRESS } from "./Constants";
import { VESU_LENDING_POOLS } from "../services/vesu";

const STRK_ADDRESS = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";

/** null = no recent price. A stored record then has no value rather than a wrong one. */
interface TokenPrices {
  wbtc_usd: number | null;
  usdc_usd: number | null;
  strk_usd: number | null;
}

const NO_PRICES: TokenPrices = { wbtc_usd: null, usdc_usd: null, strk_usd: null };

// Module-level cache so a single swap/deposit doesn't hit CoinGecko 3x, and so a
// slow/rate-limited CoinGecko can't stall the DB write path.
const PRICE_CACHE_TTL_MS = 60_000;
/** How long the last good prices may be reused while CoinGecko is failing. */
const PRICE_MAX_AGE_MS = 15 * 60_000;
const PRICE_FETCH_TIMEOUT_MS = 4_000;
let cachedPrices: TokenPrices = NO_PRICES;
let cachedAt = 0;
let inflight: Promise<TokenPrices> | null = null;

async function fetchPricesFromCoinGecko(): Promise<TokenPrices> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PRICE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=wrapped-bitcoin,usd-coin,starknet&vs_currencies=usd",
      { signal: controller.signal }
    );
    if (!response.ok) {
      throw new Error(`CoinGecko returned ${response.status}`);
    }
    const data = await response.json();
    return {
      wbtc_usd: data["wrapped-bitcoin"]?.usd || null,
      usdc_usd: data["usd-coin"]?.usd || null,
      strk_usd: data["starknet"]?.usd || null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getTokenPrices(): Promise<TokenPrices> {
  if (Date.now() - cachedAt < PRICE_CACHE_TTL_MS) {
    return cachedPrices;
  }
  // De-dupe concurrent refreshes.
  if (!inflight) {
    inflight = fetchPricesFromCoinGecko()
      .then((prices) => {
        cachedPrices = prices;
        cachedAt = Date.now();
        return prices;
      })
      .catch((error) => {
        console.error("Failed to fetch token prices:", error);
        // Don't throw: the transaction is still recorded, without a value if need be.
        return Date.now() - cachedAt < PRICE_MAX_AGE_MS ? cachedPrices : NO_PRICES;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function normalizeAddress(address: string): string {
  return address.toLowerCase().replace(/^0x0+/, '0x');
}

// LBTC, tBTC and SolvBTC track BTC, so they are recorded at the WBTC price.
const BTC_ASSETS = new Set(
  VESU_LENDING_POOLS.filter((p) => p.asset !== "USDC").map((p) => normalizeAddress(p.assetAddress))
);

type Unit = keyof TokenPrices;

function priceKeyOf(tokenAddress: string): Unit | null {
  const token = normalizeAddress(tokenAddress);
  if (token === normalizeAddress(WBTC_ADDRESS) || BTC_ASSETS.has(token)) return "wbtc_usd";
  if (token === normalizeAddress(USDC_ADDRESS)) return "usdc_usd";
  if (token === normalizeAddress(STRK_ADDRESS)) return "strk_usd";
  return null;
}

/** The amount expressed in `unit` (USD when null). null when it cannot be priced. */
async function convert(
  tokenAddress: string,
  amountRaw: string,
  decimals: number,
  unit: Unit | null
): Promise<number | null> {
  const from = priceKeyOf(tokenAddress);
  if (!from) return null;
  const amount = Number(amountRaw) / 10 ** decimals;
  if (from === unit) return amount;
  const prices = await getTokenPrices();
  const price = prices[from];
  if (price === null) return null;
  if (!unit) return amount * price;
  const unitPrice = prices[unit];
  return unitPrice === null ? null : (amount * price) / unitPrice;
}

export const convertToUsd = (tokenAddress: string, amountRaw: string, decimals: number) =>
  convert(tokenAddress, amountRaw, decimals, null);

export const convertToWbtc = (tokenAddress: string, amountRaw: string, decimals: number) =>
  convert(tokenAddress, amountRaw, decimals, "wbtc_usd");

export const convertToStrk = (tokenAddress: string, amountRaw: string, decimals: number) =>
  convert(tokenAddress, amountRaw, decimals, "strk_usd");
