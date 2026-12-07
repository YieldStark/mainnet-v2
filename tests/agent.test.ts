import { test } from "vitest";
import assert from "node:assert/strict";
import { fromRaw, toRaw } from "~/lib/agent/amount";
import { toMarkets, type VesuApiMarket } from "~/lib/agent/markets";
import { evaluate, resolvePolicy, SERVER_POLICY } from "~/lib/agent/policy";
import { buildPlan, getPositions, recommend, type Deps } from "~/lib/agent/service";
import { VESU_LENDING_POOLS } from "~/lib/services/vesu";

const venue = VESU_LENDING_POOLS.find((p) => p.id === "vesu-usdc-core")!;
const USER = "0x123";

const scaled = (n: number, decimals = 18) => ({
  value: BigInt(Math.round(n * 1e6)).toString() + "0".repeat(decimals - 6),
  decimals,
});

function apiMarket(overrides: Partial<VesuApiMarket["stats"]> = {}): VesuApiMarket {
  return {
    pool: { id: venue.poolAddress },
    vToken: { address: venue.vTokenAddress },
    address: venue.assetAddress,
    usdPrice: scaled(1),
    stats: {
      supplyApy: scaled(0.05),
      currentUtilization: scaled(0.5),
      totalSupplied: scaled(1_000_000, 6),
      ...overrides,
    },
  };
}

const u256 = (v: bigint) => ["0x" + (v & ((1n << 128n) - 1n)).toString(16), "0x" + (v >> 128n).toString(16)];

function deps(balance: bigint, api = [apiMarket()]): Deps {
  return { markets: async () => toMarkets(api), read: async () => u256(balance) };
}

const deposit = { action: "deposit" as const, marketId: venue.id, userAddress: USER, amount: "25.5" };

test("amounts convert exactly and reject bad input", () => {
  assert.equal(toRaw("25.5", 6), 25_500_000n);
  assert.equal(fromRaw(25_500_000n, 6), "25.5");
  assert.equal(toRaw("0.000000000000000001", 18), 1n);
  for (const bad of ["", "-1", "0", "1e3", "1.0000001", "abc"]) assert.throws(() => toRaw(bad, 6));
});

test("a caller can tighten the policy but never loosen it", () => {
  const loose = resolvePolicy({ maxAmountUsd: 1e12, minSuppliedUsd: 0, maxUtilizationPct: 100 });
  assert.equal(loose.maxAmountUsd, SERVER_POLICY.maxAmountUsd);
  assert.equal(loose.minSuppliedUsd, SERVER_POLICY.minSuppliedUsd);
  assert.equal(loose.maxUtilizationPct, SERVER_POLICY.maxUtilizationPct);
  assert.equal(resolvePolicy({ maxAmountUsd: 5 }).maxAmountUsd, 5);
  assert.equal(resolvePolicy({ maxAmountUsd: NaN }).maxAmountUsd, SERVER_POLICY.maxAmountUsd);
});

test("missing data stays null and blocks deposits", () => {
  const market = toMarkets([]).find((m) => m.id === venue.id)!;
  assert.equal(market.supplyApyPct, null);
  assert.ok(market.riskFlags.includes("data-unavailable"));
  assert.ok(evaluate("deposit", market, null, resolvePolicy()).some((c) => !c.passed));
});

test("a market reporting a different token is not trusted", () => {
  const wrong = { ...apiMarket(), address: "0xdead" };
  assert.equal(toMarkets([wrong]).find((m) => m.id === venue.id)!.supplyApyPct, null);
});

test("deposit plan approves the exact amount and pays shares to the user", async () => {
  const plan = await buildPlan(deposit, deps(100_000_000n));
  assert.equal(plan.approved, true);
  const [approve, call] = plan.calls;
  assert.equal(approve.entrypoint, "approve");
  assert.equal(approve.contractAddress, venue.assetAddress);
  assert.equal(approve.calldata[0], venue.vTokenAddress);
  assert.equal(BigInt(approve.calldata[1]), 25_500_000n);
  assert.equal(call.contractAddress, venue.vTokenAddress);
  assert.equal(BigInt(call.calldata[2]), BigInt(USER));
});

test("rejected plans carry no calls", async () => {
  const cases = [
    buildPlan(deposit, deps(1n)), // not enough balance
    buildPlan({ ...deposit, amount: "20000" }, deps(10n ** 12n)), // over server cap
    buildPlan({ ...deposit, policy: { maxAmountUsd: 10 } }, deps(10n ** 12n)),
    buildPlan(deposit, deps(10n ** 12n, [apiMarket({ currentUtilization: scaled(0.99) })])),
  ];
  for (const plan of await Promise.all(cases)) {
    assert.equal(plan.approved, false);
    assert.deepEqual(plan.calls, []);
  }
});

test("withdrawals are not trapped by deposit limits", async () => {
  const plan = await buildPlan(
    { ...deposit, action: "withdraw", amount: "50000", policy: { maxAmountUsd: 1 } },
    deps(10n ** 12n, [apiMarket({ currentUtilization: scaled(0.99) })])
  );
  assert.equal(plan.approved, true);
  assert.equal(plan.calls.length, 1);
  assert.equal(BigInt(plan.calls[0].calldata[2]), BigInt(USER));
  assert.equal(BigInt(plan.calls[0].calldata[3]), BigInt(USER));
  assert.ok(plan.warnings.length > 0);
});

test("bad requests are refused", async () => {
  await assert.rejects(buildPlan({ ...deposit, userAddress: "0x0" }, deps(1n)));
  await assert.rejects(buildPlan({ ...deposit, marketId: "nope" }, deps(1n)));
  await assert.rejects(buildPlan({ ...deposit, action: "transfer" as never }, deps(1n)));
});

test("recommendation explains rejections", async () => {
  const result = await recommend("usdc", "100", {}, deps(0n));
  assert.deepEqual(result.eligible.map((m) => m.id), [venue.id]);
  assert.ok(result.rejected.length > 0);
});

test("failed position reads are reported, not hidden", async () => {
  const result = await getPositions(USER, {
    markets: async () => toMarkets([apiMarket()]),
    read: async () => {
      throw new Error("rpc down");
    },
  });
  assert.deepEqual(result.positions, []);
  assert.equal(result.unavailableMarkets.length, VESU_LENDING_POOLS.length);
});

test("a malformed limit fails the request instead of being ignored", async () => {
  for (const policy of [{ maxAmountUsd: null }, { maxAmountUsd: "5" }, { maxAmount: 5 }, { allowedAssets: "USDC" }, null]) {
    await assert.rejects(buildPlan({ ...deposit, policy: policy as never }, deps(10n ** 12n)), /policy/);
  }
});

test("oversized amounts are refused as bad input", async () => {
  assert.throws(() => toRaw("9".repeat(90), 18), /too large/);
  assert.throws(() => toRaw("1".repeat(101), 6), /too long/);
});
