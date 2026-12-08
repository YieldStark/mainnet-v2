// What the app offers on Base. Add a vault only after checking it on-chain.
import type { Address, Hex } from "viem";
import { Attribution } from "ox/erc8021";
import { createConfig, fallback, http, injected } from "wagmi";
import { base } from "wagmi/chains";

export { base };

export const RPC_URLS = [
  import.meta.env.VITE_BASE_RPC_URL as string | undefined,
  "https://base-rpc.publicnode.com",
  "https://base.drpc.org",
  // Last: it rate-limits quickly.
  "https://mainnet.base.org",
].filter((url): url is string => Boolean(url));

export const wagmiConfig = createConfig({
  chains: [base],
  // Browser wallets announce themselves (EIP-6963); this is the fallback.
  connectors: [injected()],
  transports: { [base.id]: fallback(RPC_URLS.map((url) => http(url))) },
});

export const WETH: Address = "0x4200000000000000000000000000000000000006";

export interface BaseVault {
  id: string;
  name: string;
  curator: string;
  /** A Morpho Vault V1 (ERC-4626). */
  address: Address;
  asset: { symbol: "USDC" | "WETH"; address: Address; decimals: number };
  /** Most one wallet may hold here through this app while Base is in beta. */
  cap: string;
}

const USDC = {
  symbol: "USDC" as const,
  address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address,
  decimals: 6,
};

export const BASE_VAULTS: BaseVault[] = [
  {
    id: "gauntlet-usdc-prime",
    name: "Gauntlet USDC Prime",
    curator: "Gauntlet",
    address: "0xeE8F4eC5672F09119b96Ab6fB59C27E1b7e44b61",
    asset: USDC,
    cap: "1000",
  },
  {
    id: "steakhouse-usdc",
    name: "Steakhouse USDC",
    curator: "Steakhouse",
    address: "0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183",
    asset: USDC,
    cap: "1000",
  },
  {
    id: "moonwell-weth",
    name: "Moonwell Flagship ETH",
    curator: "Moonwell",
    address: "0xa0E430870c4604CcfC7B38Ca7845B1FF653D0ff1",
    asset: { symbol: "WETH", address: WETH, decimals: 18 },
    cap: "0.3",
  },
];

/**
 * The ERC-8021 suffix that credits a transaction to this app's Builder Code
 * (registered at base.dev). Empty until VITE_BASE_BUILDER_CODE is set.
 */
export function builderSuffix(
  code: string | undefined = import.meta.env.VITE_BASE_BUILDER_CODE
): Hex | undefined {
  const trimmed = code?.trim();
  return trimmed ? Attribution.toDataSuffix({ codes: [trimmed] }) : undefined;
}
