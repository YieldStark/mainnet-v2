import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { mainnet } from '@starknet-react/chains'
import type { Chain } from '@starknet-react/chains'
import { RPC_PROVIDERS } from '~/lib/utils/rpcEndpoints'

export interface NetworkConfig {
  id: string
  name: string
  chain: Chain
  rpcUrl: string
  explorerUrl: string
  isTestnet: boolean
}

export const SUPPORTED_NETWORKS: NetworkConfig[] = [
  {
    id: 'mainnet-publicnode',
    name: 'Starknet Mainnet (PublicNode)',
    chain: mainnet,
    rpcUrl: RPC_PROVIDERS.PUBLICNODE,
    explorerUrl: 'https://voyager.online',
    isTestnet: false,
  },
  {
    id: 'mainnet-zan',
    name: 'Starknet Mainnet (ZAN)',
    chain: mainnet,
    rpcUrl: RPC_PROVIDERS.ZAN,
    explorerUrl: 'https://voyager.online',
    isTestnet: false,
  },
]

/**
 * Saved settings carry a copy of the endpoint URL, so always replace them with
 * the current definition. Retired endpoints fall back to the default.
 */
export function migrateNetworkState(persisted: unknown) {
  const savedId = (persisted as { currentNetwork?: { id?: string } } | undefined)
    ?.currentNetwork?.id
  return {
    currentNetwork:
      SUPPORTED_NETWORKS.find((network) => network.id === savedId) ??
      SUPPORTED_NETWORKS[0],
  }
}

interface NetworkStore {
  currentNetwork: NetworkConfig
  setCurrentNetwork: (network: NetworkConfig) => void
  getNetworkById: (id: string) => NetworkConfig | undefined
  isNetworkSupported: (chainId: string) => boolean
}

export const useNetworkStore = create<NetworkStore>()(
  persist(
    (set, get) => ({
      currentNetwork: SUPPORTED_NETWORKS[0],

      setCurrentNetwork: (network: NetworkConfig) => {
        set({ currentNetwork: network })
      },

      getNetworkById: (id: string) => {
        return SUPPORTED_NETWORKS.find((network) => network.id === id)
      },

      isNetworkSupported: (chainId: string) => {
        return SUPPORTED_NETWORKS.some(
          (network) => network.chain.id.toString() === chainId
        )
      },
    }),
    {
      name: 'network-storage',
      version: 4,
      // Save the id only. The full config holds a BigInt chain id, which
      // JSON.stringify rejects, so nothing would be written.
      partialize: (state) => ({ currentNetwork: { id: state.currentNetwork.id } }),
      migrate: migrateNetworkState,
      // Runs on every load: rebuild the full config from the saved id.
      merge: (persisted, current) => ({ ...current, ...migrateNetworkState(persisted) }),
    }
  )
)
