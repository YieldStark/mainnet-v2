import { useState, useEffect, useMemo } from 'react'
import { Check } from 'lucide-react'
import { motion } from 'framer-motion'
import { useVesuPoolData } from '~/hooks/useVesuPoolData'
import { useTrovesStrategies } from '~/hooks/useTrovesStrategies'
import { useWalletStore } from '~/providers/wallet-store-provider'
import { useNetworkStore } from '~/stores/network-store'
import {
  VESU_LENDING_POOLS,
  getVTokenBalance,
  convertSharesToAssets,
} from '~/lib/services/vesu'
import {
  getVaultAddress,
  getTrovesVaultShareBalance,
  getTrovesVaultTotalSupply,
  isClosedToDeposits,
} from '~/lib/services/troves'
import { valueHoldings, type Holding } from '~/lib/utils/positionValue'

interface PositionCard {
  protocol: string
  /** null = held but could not be valued. */
  userPositionUsd: number | null
  apyDisplay: string
  logoPath: string
}

function formatUsd(usd: number): string {
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(2)}M`
  if (usd >= 1e3) return `$${(usd / 1e3).toFixed(2)}K`
  return `$${usd.toFixed(2)}`
}

const CurrentPositions = () => {
  const address = useWalletStore((state) => state.vaultAddress)
  const currentNetwork = useNetworkStore((state) => state.currentNetwork)
  const { poolsData: vesuPools, isLoading: vesuLoading } = useVesuPoolData()
  const { strategies: trovesWbtcStrategies, isLoading: trovesLoading } = useTrovesStrategies()

  /** null = a balance could not be read. */
  const [vesuHoldings, setVesuHoldings] = useState<Holding[] | null>([])
  const [userEkuboUsd, setUserEkuboUsd] = useState<number | null>(0)
  const [userLoading, setUserLoading] = useState(true)
  const [positions, setPositions] = useState<PositionCard[]>([])

  const protocolLoading = vesuLoading || trovesLoading

  const vesuWeightedApy = useMemo(() => {
    let totalTvl = 0
    let sum = 0
    vesuPools.forEach((pool) => {
      if (pool.apyPct === null || pool.tvlUsd === null) return
      totalTvl += pool.tvlUsd
      sum += pool.tvlUsd * pool.apyPct
    })
    return totalTvl > 0 ? sum / totalTvl : null
  }, [vesuPools])

  const ekuboWeightedApy = useMemo(() => {
    let totalTvl = 0
    let sum = 0
    trovesWbtcStrategies.forEach((s) => {
      if (s.apy == null || s.tvlUsd == null || isClosedToDeposits(s)) return
      totalTvl += s.tvlUsd
      sum += s.tvlUsd * s.apy * 100
    })
    return totalTvl > 0 ? sum / totalTvl : null
  }, [trovesWbtcStrategies])

  // Priced separately from the balance reads, so a price refresh does not
  // re-read the chain.
  const userVesuUsd = useMemo(
    () => (vesuHoldings === null ? null : valueHoldings(vesuHoldings, vesuPools)),
    [vesuHoldings, vesuPools]
  )

  useEffect(() => {
    if (!address || !currentNetwork.rpcUrl) {
      setVesuHoldings([])
      setUserEkuboUsd(0)
      setUserLoading(false)
      return
    }

    let cancelled = false
    setUserLoading(true)
    const rpcUrl = currentNetwork.rpcUrl

    const fetchUserPositions = async () => {
      const holdings: Holding[] = []
      let ekuboUsd = 0
      let ekuboUnpriced = false
      let vesuUnread = false

      try {
        for (const pool of VESU_LENDING_POOLS) {
          try {
            const vTokenBalance = await getVTokenBalance(rpcUrl, pool.vTokenAddress, address)
            if (vTokenBalance === 0n) continue
            const assetAmount = await convertSharesToAssets(
              rpcUrl,
              pool.vTokenAddress,
              vTokenBalance
            )
            const amount = Number(assetAmount) / 10 ** pool.decimals
            holdings.push({ vTokenAddress: pool.vTokenAddress, amount })
          } catch {
            vesuUnread = true
          }
        }

        if (trovesWbtcStrategies.length > 0) {
          for (const strategy of trovesWbtcStrategies) {
            try {
              const vaultAddr = getVaultAddress(strategy)
              const shareBalance = await getTrovesVaultShareBalance(rpcUrl, vaultAddr, address)
              if (shareBalance === 0n) continue
              const totalSupply = await getTrovesVaultTotalSupply(rpcUrl, vaultAddr)
              if (strategy.tvlUsd === null) ekuboUnpriced = true
              if (totalSupply > 0n && strategy.tvlUsd !== null && strategy.tvlUsd > 0) {
                const ratio = Number(shareBalance) / Number(totalSupply)
                ekuboUsd += ratio * strategy.tvlUsd
              }
            } catch {
              ekuboUnpriced = true
            }
          }
        }
      } finally {
        if (!cancelled) {
          setVesuHoldings(vesuUnread ? null : holdings)
          setUserEkuboUsd(ekuboUnpriced ? null : ekuboUsd)
          setUserLoading(false)
        }
      }
    }

    fetchUserPositions()
    return () => {
      cancelled = true
    }
  }, [address, currentNetwork.rpcUrl, trovesWbtcStrategies])

  useEffect(() => {
    if (protocolLoading) return
    setPositions([
      {
        protocol: 'Vesu',
        userPositionUsd: userVesuUsd,
        apyDisplay: vesuWeightedApy === null ? '—' : `${vesuWeightedApy.toFixed(2)}%`,
        logoPath: '/supported_platforms/vesu_brand.png',
      },
      {
        protocol: 'Ekubo',
        userPositionUsd: userEkuboUsd,
        apyDisplay: ekuboWeightedApy === null ? '—' : `${ekuboWeightedApy.toFixed(2)}%`,
        logoPath: '/supported_platforms/ekubo.png',
      },
    ])
  }, [protocolLoading, userVesuUsd, userEkuboUsd, vesuWeightedApy, ekuboWeightedApy])

  const loading = protocolLoading || userLoading

  if (loading) {
    return (
      <div className="bg-[#101D22] rounded-4xl p-4 lg:p-6">
        <h3 className="text-base lg:text-lg font-medium text-white mb-4 lg:mb-6">
          Current Positions
        </h3>
        <div className="flex items-center justify-center py-12">
          <div className="w-8 h-8 border-2 border-[#97FCE4] border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    )
  }

  return (
    <div className="bg-[#101D22] rounded-4xl p-4 lg:p-6">
      <div className="flex items-center justify-between mb-4 lg:mb-6">
        <h3 className="text-base lg:text-lg font-medium text-white">
          Current Positions
        </h3>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
        {positions.map((position, index) => (
          <motion.div
            key={position.protocol}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.1 }}
            whileHover={{
              scale: 1.02,
              boxShadow: '0 10px 25px rgba(0,0,0,0.1)',
            }}
            className="bg-[#0F1A1F] rounded-xl p-4 lg:p-6 relative overflow-hidden"
          >
            <div className="space-y-4">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-xs lg:text-sm text-gray-400 mb-1">Your position</p>
                  <span className="text-xl lg:text-2xl font-bold text-white">
                    {position.userPositionUsd === null ? '—' : formatUsd(position.userPositionUsd)}
                  </span>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400 mb-1">APY</p>
                  <span className="text-base lg:text-lg font-semibold text-[#97FCE4]">
                    {position.apyDisplay}
                  </span>
                </div>
              </div>

              <div className="flex justify-between items-center pt-2">
                <div className="flex items-center">
                  <img
                    src={position.logoPath}
                    alt={position.protocol}
                    width={position.protocol === 'Vesu' ? 50 : 35}
                    height={35}
                    className="object-contain"
                  />
                </div>
                <div className="flex items-center space-x-1">
                  <Check className="w-3 lg:w-4 h-3 lg:h-4 text-[#97FCE4]" />
                  <span className="text-xs lg:text-sm text-gray-400">Audited</span>
                </div>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  )
}

export default CurrentPositions
