export interface Holding {
  vTokenAddress: string;
  /** In units of the underlying asset. */
  amount: number;
}

/**
 * USD value of the holdings at live prices. null when any held asset has no
 * price: a partial total would read as the whole position.
 */
export function valueHoldings(
  holdings: Holding[],
  pools: { vTokenAddress: string; priceUsd: number | null }[]
): number | null {
  let total = 0;
  for (const holding of holdings) {
    const price = pools.find(
      (p) => p.vTokenAddress.toLowerCase() === holding.vTokenAddress.toLowerCase()
    )?.priceUsd;
    if (price == null) return null;
    total += holding.amount * price;
  }
  return total;
}
