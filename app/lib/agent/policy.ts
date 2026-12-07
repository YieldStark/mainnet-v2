// Deterministic guardrails. No model output can change what is allowed here:
// callers may only make a limit stricter than the server ceiling.
import type { Market, PlanAction, Policy, PolicyCheck, RiskFlag } from "./types";

export const SERVER_POLICY: Policy = {
  maxAmountUsd: 10_000,
  maxUtilizationPct: 95,
  minSuppliedUsd: 100_000,
  maxSupplyApyPct: 30,
  allowedAssets: [],
};

function stricter(
  requested: number | undefined,
  ceiling: number,
  pick: (a: number, b: number) => number
): number {
  return typeof requested === "number" && Number.isFinite(requested) && requested >= 0
    ? pick(requested, ceiling)
    : ceiling;
}

export function resolvePolicy(requested: Partial<Policy> = {}): Policy {
  return {
    maxAmountUsd: stricter(requested.maxAmountUsd, SERVER_POLICY.maxAmountUsd, Math.min),
    maxUtilizationPct: stricter(requested.maxUtilizationPct, SERVER_POLICY.maxUtilizationPct, Math.min),
    minSuppliedUsd: stricter(requested.minSuppliedUsd, SERVER_POLICY.minSuppliedUsd, Math.max),
    maxSupplyApyPct: stricter(requested.maxSupplyApyPct, SERVER_POLICY.maxSupplyApyPct, Math.min),
    allowedAssets: requested.allowedAssets ?? [],
  };
}

export function riskFlags(
  m: Pick<Market, "supplyApyPct" | "utilizationPct" | "suppliedUsd" | "deprecated">
): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (m.deprecated) flags.push("deprecated");
  if (m.supplyApyPct === null || m.utilizationPct === null || m.suppliedUsd === null) {
    flags.push("data-unavailable");
  }
  if (m.utilizationPct !== null && m.utilizationPct > SERVER_POLICY.maxUtilizationPct) {
    flags.push("high-utilization");
  }
  if (m.suppliedUsd !== null && m.suppliedUsd < SERVER_POLICY.minSuppliedUsd) {
    flags.push("low-liquidity");
  }
  if (m.supplyApyPct !== null && m.supplyApyPct > SERVER_POLICY.maxSupplyApyPct) {
    flags.push("unusual-apy");
  }
  return flags;
}

/**
 * Withdrawals reduce exposure, so only the asset allowlist applies to them:
 * a size cap or a risk limit must never trap a user in a deteriorating market.
 */
export function evaluate(
  action: PlanAction,
  market: Market,
  amountUsd: number | null,
  policy: Policy
): PolicyCheck[] {
  const checks: PolicyCheck[] = [];
  const add = (rule: string, passed: boolean, detail: string) =>
    checks.push({ rule, passed, detail });

  const allowed = policy.allowedAssets.map((a) => a.toLowerCase());
  add(
    "asset-allowlist",
    allowed.length === 0 || allowed.includes(market.asset.symbol.toLowerCase()),
    `${market.asset.symbol}; allowed: ${policy.allowedAssets.join(", ") || "any listed"}`
  );
  if (action === "withdraw") return checks;

  const show = (v: number | null, unit = "") => (v === null ? "unknown" : `${v.toFixed(2)}${unit}`);

  add("market-active", !market.deprecated, market.deprecated ? "Market is deprecated" : "Active");
  add(
    "max-amount",
    amountUsd !== null && amountUsd <= policy.maxAmountUsd,
    `$${show(amountUsd)} of $${policy.maxAmountUsd} limit`
  );
  add(
    "max-utilization",
    market.utilizationPct !== null && market.utilizationPct <= policy.maxUtilizationPct,
    `${show(market.utilizationPct, "%")} (limit ${policy.maxUtilizationPct}%)`
  );
  add(
    "min-liquidity",
    market.suppliedUsd !== null && market.suppliedUsd >= policy.minSuppliedUsd,
    `$${show(market.suppliedUsd)} supplied (minimum $${policy.minSuppliedUsd})`
  );
  add(
    "max-apy",
    market.supplyApyPct !== null && market.supplyApyPct <= policy.maxSupplyApyPct,
    `${show(market.supplyApyPct, "%")} (limit ${policy.maxSupplyApyPct}%)`
  );
  return checks;
}
