// Shared shapes for the agent layer. Types only, so the browser can import them.

export type Protocol = "vesu";
export type PlanAction = "deposit" | "withdraw";

export interface Market {
  id: string;
  name: string;
  protocol: Protocol;
  poolAddress: string;
  vaultAddress: string;
  asset: { symbol: string; address: string; decimals: number };
  /** Base supply APY in percent, excluding token incentives. null = unknown. */
  supplyApyPct: number | null;
  utilizationPct: number | null;
  suppliedUsd: number | null;
  assetPriceUsd: number | null;
  deprecated: boolean;
  riskFlags: RiskFlag[];
}

export type RiskFlag =
  | "data-unavailable"
  | "deprecated"
  | "high-utilization"
  | "low-liquidity"
  | "unusual-apy";

export interface Policy {
  maxAmountUsd: number;
  maxUtilizationPct: number;
  minSuppliedUsd: number;
  maxSupplyApyPct: number;
  /** Asset symbols the agent may touch. Empty = every listed asset. */
  allowedAssets: string[];
}

export interface PolicyCheck {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface StarknetCall {
  contractAddress: string;
  entrypoint: string;
  calldata: string[];
}

export interface Plan {
  action: PlanAction;
  market: Market;
  userAddress: string;
  amount: string;
  amountRaw: string;
  amountUsd: number | null;
  approved: boolean;
  checks: PolicyCheck[];
  warnings: string[];
  /** Unsigned calls for the user's wallet. Empty when the plan is rejected. */
  calls: StarknetCall[];
  expiresAt: string;
  /** Lifetime from creation, for clients whose clock may differ from ours. */
  ttlSeconds: number;
}

export interface Position {
  marketId: string;
  asset: string;
  amount: string;
  amountUsd: number | null;
  supplyApyPct: number | null;
}
