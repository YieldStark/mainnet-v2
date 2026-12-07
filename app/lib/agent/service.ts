// The operations behind both the HTTP API and the MCP tools. Nothing here
// holds keys or signs: plans are unsigned calls for the user's own wallet.
import { uint256 } from "starknet";
import { fromRaw, toRaw } from "./amount";
import { readContract, readU256, type ReadContract } from "./chain";
import { getMarkets } from "./markets";
import { evaluate, resolvePolicy } from "./policy";
import type { Market, Plan, PlanAction, Policy, Position, StarknetCall } from "./types";

const PLAN_TTL_MS = 5 * 60_000;

/** A problem with the request itself; safe to show to the caller. */
export class AgentError extends Error {}

export interface Deps {
  markets: () => Promise<Market[]>;
  read: ReadContract;
}

const live: Deps = { markets: getMarkets, read: readContract };

export function parseAddress(value: unknown): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) {
    throw new AgentError("userAddress must be a Starknet address");
  }
  const n = BigInt(value);
  if (n === 0n || n >= 1n << 251n) throw new AgentError("userAddress is out of range");
  return `0x${n.toString(16).padStart(64, "0")}`;
}

const LIMITS = ["maxAmountUsd", "maxUtilizationPct", "minSuppliedUsd", "maxSupplyApyPct"] as const;

/**
 * A limit the caller meant to set but sent malformed must fail the request.
 * Ignoring it would silently apply the looser server ceiling instead.
 */
function parsePolicy(value: unknown): Policy {
  if (value === undefined) return resolvePolicy();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AgentError("policy must be an object");
  }
  const input = value as Record<string, unknown>;
  for (const [key, v] of Object.entries(input)) {
    if (key === "allowedAssets") {
      if (!Array.isArray(v) || !v.every((a) => typeof a === "string")) {
        throw new AgentError("policy.allowedAssets must be a list of symbols");
      }
    } else if (!(LIMITS as readonly string[]).includes(key)) {
      throw new AgentError(`Unknown policy field ${key}`);
    } else if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
      throw new AgentError(`policy.${key} must be a non-negative number`);
    }
  }
  return resolvePolicy(input as Partial<Policy>);
}

/** Markets for an asset that pass every deposit rule, best base APY first. */
export async function recommend(
  asset: string,
  amount: string | undefined,
  requested: Partial<Policy> = {},
  deps: Deps = live
) {
  const policy = parsePolicy(requested);
  const all = (await deps.markets()).filter(
    (m) => m.asset.symbol.toLowerCase() === asset.toLowerCase()
  );
  if (all.length === 0) throw new AgentError(`No market lists the asset ${asset}`);

  const judged = all.map((market) => {
    let amountUsd: number | null = 0;
    if (amount) {
      const raw = parseAmount(amount, market.asset.decimals);
      amountUsd = usdValue(raw, market);
    }
    return { market, failed: evaluate("deposit", market, amountUsd, policy).filter((c) => !c.passed) };
  });

  return {
    policy,
    eligible: judged
      .filter((j) => j.failed.length === 0)
      .map((j) => j.market)
      .sort((a, b) => (b.supplyApyPct ?? 0) - (a.supplyApyPct ?? 0)),
    rejected: judged
      .filter((j) => j.failed.length > 0)
      .map((j) => ({ marketId: j.market.id, reasons: j.failed.map((c) => `${c.rule}: ${c.detail}`) })),
  };
}

function parseAmount(amount: string, decimals: number): bigint {
  try {
    return toRaw(amount, decimals);
  } catch (error) {
    throw new AgentError((error as Error).message);
  }
}

function usdValue(raw: bigint, market: Market): number | null {
  return market.assetPriceUsd === null
    ? null
    : Number(fromRaw(raw, market.asset.decimals)) * market.assetPriceUsd;
}

export interface PlanRequest {
  action: PlanAction;
  marketId: string;
  userAddress: string;
  amount: string;
  policy?: Partial<Policy>;
}

export async function buildPlan(request: PlanRequest, deps: Deps = live): Promise<Plan> {
  const { action } = request;
  if (action !== "deposit" && action !== "withdraw") {
    throw new AgentError("action must be deposit or withdraw");
  }
  const user = parseAddress(request.userAddress);
  const market = (await deps.markets()).find((m) => m.id === request.marketId);
  if (!market) throw new AgentError(`Unknown marketId ${request.marketId}`);

  const raw = parseAmount(String(request.amount ?? ""), market.asset.decimals);
  const amountUsd = usdValue(raw, market);
  const checks = evaluate(action, market, amountUsd, parsePolicy(request.policy));

  // Preflight against the chain so the user is not asked to sign a revert.
  const available =
    action === "deposit"
      ? await readU256(deps.read, market.asset.address, "balance_of", [user])
      : await readU256(deps.read, market.vaultAddress, "max_withdraw", [user]);
  checks.push({
    rule: action === "deposit" ? "wallet-balance" : "withdrawable",
    passed: raw <= available,
    detail: `${fromRaw(available, market.asset.decimals)} ${market.asset.symbol} available`,
  });

  const approved = checks.every((c) => c.passed);
  const { low, high } = uint256.bnToUint256(raw);
  const value = [String(low), String(high)];

  // Receiver and owner are always the user: a plan cannot move funds elsewhere.
  // The approval is for the exact amount, never unlimited.
  const calls: StarknetCall[] =
    action === "deposit"
      ? [
          { contractAddress: market.asset.address, entrypoint: "approve", calldata: [market.vaultAddress, ...value] },
          { contractAddress: market.vaultAddress, entrypoint: "deposit", calldata: [...value, user] },
        ]
      : [{ contractAddress: market.vaultAddress, entrypoint: "withdraw", calldata: [...value, user, user] }];

  const warnings = market.riskFlags.map((f) => `Market risk flag: ${f}`);
  if (action === "withdraw" && market.utilizationPct !== null && market.utilizationPct > 95) {
    warnings.push("High utilization can limit how much is withdrawable right now");
  }

  return {
    action,
    market,
    userAddress: user,
    amount: fromRaw(raw, market.asset.decimals),
    amountRaw: raw.toString(),
    amountUsd,
    approved,
    checks,
    warnings,
    calls: approved ? calls : [],
    expiresAt: new Date(Date.now() + PLAN_TTL_MS).toISOString(),
    ttlSeconds: PLAN_TTL_MS / 1000,
  };
}

export async function getPositions(userAddress: string, deps: Deps = live) {
  const user = parseAddress(userAddress);
  const markets = await deps.markets();
  const results = await Promise.allSettled(
    markets.map(async (m): Promise<Position | null> => {
      const shares = await readU256(deps.read, m.vaultAddress, "balance_of", [user]);
      if (shares === 0n) return null;
      const { low, high } = uint256.bnToUint256(shares);
      const assets = await readU256(deps.read, m.vaultAddress, "convert_to_assets", [String(low), String(high)]);
      return {
        marketId: m.id,
        asset: m.asset.symbol,
        amount: fromRaw(assets, m.asset.decimals),
        amountUsd: usdValue(assets, m),
        supplyApyPct: m.supplyApyPct,
      };
    })
  );
  return {
    userAddress: user,
    positions: results.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : [])),
    // Report failed reads so an empty list is never mistaken for "no funds".
    unavailableMarkets: markets.filter((_, i) => results[i].status === "rejected").map((m) => m.id),
  };
}
