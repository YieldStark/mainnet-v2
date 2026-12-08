// APY and size of the listed vaults, from Morpho's public API.
import { BASE_VAULTS } from "./config";

export interface VaultYield {
  /** Net of the vault's fee, as a fraction. Null when unknown. */
  apy: number | null;
  tvlUsd: number | null;
}

const API = "https://api.morpho.org/graphql";
const CACHE_MS = 60_000;
let cache: { at: number; yields: Record<string, VaultYield> } | null = null;

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export async function getBaseYields(): Promise<Record<string, VaultYield>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.yields;
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query ($a: [String!]) { vaults(where: { address_in: $a, chainId_in: [8453] }) {
        items { address state { netApy totalAssetsUsd } } } }`,
      variables: { a: BASE_VAULTS.map((v) => v.address) },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Morpho API returned ${res.status}`);
  const items = (await res.json())?.data?.vaults?.items;
  if (!Array.isArray(items)) throw new Error("Morpho API returned an unexpected shape");

  const yields: Record<string, VaultYield> = {};
  for (const vault of BASE_VAULTS) {
    const item = items.find((i) => String(i?.address).toLowerCase() === vault.address.toLowerCase());
    yields[vault.id] = {
      apy: finite(item?.state?.netApy),
      tvlUsd: finite(item?.state?.totalAssetsUsd),
    };
  }
  cache = { at: Date.now(), yields };
  return yields;
}
