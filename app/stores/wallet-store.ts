import { createStore } from 'zustand/vanilla'
import { fetchWbtcBalance } from '~/lib/utils/fetchWbtcBalance'
import {
  getShieldedBalanceMap,
  isStrk20Wallet,
  privateLendPools,
  probePrivacySupport,
  type ShieldedBalanceMap,
} from '~/lib/services/strk20'
import { USDC_ADDRESS, WBTC_ADDRESS } from '~/lib/utils/Constants'

interface ConnectedWallet {
  address: string
  account?: {
    address: string
  }
}

export type WalletState = {
  wallet: ConnectedWallet | null
  isConnected: boolean
  vaultAddress: string
  /** Bumped on an account switch, so pages can start over. */
  accountEpoch: number
  totalBalance: number
  vesuBalance: number
  ekuboBalance: number
  agentROI: number
  privacySupported: boolean
  privacyMode: boolean
  shieldedBalances: ShieldedBalanceMap
}

export type WalletActions = {
  connectWallet: (walletAccount?: ConnectedWallet) => Promise<void>
  disconnectWallet: () => void
  /** Adopt the wallet's active account. True if it changed. */
  syncAccount: () => boolean
  updateBalances: (rpcUrl?: string) => Promise<void>
  setVaultAddress: (address: string) => void
  setTotalBalance: (balance: number) => void
  setPrivacyMode: (enabled: boolean) => void
  refreshShieldedBalances: () => Promise<void>
}

export type WalletStore = WalletState & WalletActions

export const defaultInitState: WalletState = {
  wallet: null,
  isConnected: false,
  vaultAddress: '',
  accountEpoch: 0,
  totalBalance: 0,
  vesuBalance: 0,
  ekuboBalance: 0,
  agentROI: 0,
  privacySupported: false,
  privacyMode: false,
  shieldedBalances: {},
}

function tokenDecimalsMap(): Record<string, number> {
  const map: Record<string, number> = {
    [WBTC_ADDRESS]: 8,
    [USDC_ADDRESS]: 6,
  }
  for (const pool of privateLendPools()) {
    map[pool.vTokenAddress] = pool.decimals
  }
  return map
}

export const createWalletStore = (
  initState: WalletState = defaultInitState
) => {
  return createStore<WalletStore>()((set, get) => ({
    ...initState,
    connectWallet: async (walletAccount?: ConnectedWallet) => {
      try {
        let address = ''

        if (walletAccount) {
          address =
            walletAccount?.account?.address || walletAccount?.address || ''
        }

        const privacySupported = walletAccount
          ? await probePrivacySupport(walletAccount)
          : isStrk20Wallet(get().wallet)

        set({
          isConnected: true,
          wallet: walletAccount || get().wallet,
          vaultAddress: address,
          privacySupported,
          privacyMode: privacySupported ? get().privacyMode : false,
        })

        if (privacySupported) {
          await get().refreshShieldedBalances()
        }
      } catch (error) {
        console.error('Failed to connect wallet:', error)
      }
    },
    disconnectWallet: () => {
      set({
        wallet: null,
        isConnected: false,
        totalBalance: 0,
        vesuBalance: 0,
        ekuboBalance: 0,
        privacySupported: false,
        privacyMode: false,
        shieldedBalances: {},
      })
    },
    syncAccount: () => {
      const { wallet, isConnected, vaultAddress } = get()
      const live = wallet?.account?.address || wallet?.address
      if (!isConnected || !live || !vaultAddress) return false
      // Compare as numbers: wallets differ in padding and letter case.
      if (BigInt(live) === BigInt(vaultAddress)) return false
      set({
        vaultAddress: live,
        accountEpoch: get().accountEpoch + 1,
        totalBalance: 0,
        vesuBalance: 0,
        ekuboBalance: 0,
        shieldedBalances: {},
      })
      return true
    },
    updateBalances: async (rpcUrl?: string) => {
      try {
        const { vaultAddress } = get()
        if (rpcUrl && vaultAddress) {
          const balance = await fetchWbtcBalance(rpcUrl, vaultAddress)
          // The account may have changed while this was loading.
          if (get().vaultAddress === vaultAddress) set({ totalBalance: balance })
        }
        if (get().privacySupported) {
          await get().refreshShieldedBalances()
        }
      } catch (error) {
        console.error('Failed to update balances:', error)
      }
    },
    setVaultAddress: (address: string) => {
      set({ vaultAddress: address })
    },
    setTotalBalance: (balance: number) => {
      set({ totalBalance: balance })
    },
    setPrivacyMode: (enabled: boolean) => {
      const { privacySupported } = get()
      set({ privacyMode: enabled && privacySupported })
    },
    refreshShieldedBalances: async () => {
      const { wallet, privacySupported, vaultAddress } = get()
      if (!privacySupported || !wallet) {
        set({ shieldedBalances: {} })
        return
      }
      try {
        const shieldedBalances = await getShieldedBalanceMap(
          wallet,
          tokenDecimalsMap()
        )
        // The account may have changed while this was loading.
        if (get().vaultAddress === vaultAddress) set({ shieldedBalances })
      } catch (error) {
        console.error('Failed to fetch shielded balances:', error)
      }
    },
  }))
}
