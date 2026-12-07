/**
 * Public Starknet mainnet RPC nodes the app may use. This is also the
 * allowlist for the /api/rpc proxy. Keep this file free of imports so server,
 * browser and tests can all use it.
 */
export const RPC_PROVIDERS = {
  PUBLICNODE: 'https://starknet-rpc.publicnode.com',
  ZAN: 'https://api.zan.top/public/starknet-mainnet',
} as const

export const DEFAULT_RPC_URL: string = RPC_PROVIDERS.PUBLICNODE
