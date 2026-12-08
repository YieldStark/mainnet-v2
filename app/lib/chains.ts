// The chains the app can show. The address bar says which one is active, so a
// link or a reload always lands on the same chain.
export const CHAINS = {
  starknet: { id: "starknet", name: "Starknet", home: "/dashboard", icon: "/supported_chains/starknet.png" },
  base: { id: "base", name: "Base", home: "/base", icon: "/supported_chains/base.svg" },
} as const;

export type AppChain = keyof typeof CHAINS;

export function chainForPath(pathname: string): AppChain {
  return pathname === "/base" || pathname.startsWith("/base/") ? "base" : "starknet";
}
