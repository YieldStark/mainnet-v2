import { valueHoldings } from "~/lib/utils/positionValue";
import { expect, test, vi } from "vitest";
import { VESU_LENDING_POOLS } from "~/lib/services/vesu";
import { toPoolStats } from "~/lib/services/vesuPoolDataRPC";
import { confirmSubmitted, waitForSuccess } from "~/lib/utils/waitForSuccess";
import { fetchTrovesStrategies } from "~/lib/services/troves";

const e18 = (v: string) => ({ value: v, decimals: 18 });
const market = {
  usdPrice: e18("50000000000000000000000"), // $50,000
  stats: {
    supplyApy: e18("15000000000000000"), // 1.5%
    borrowApr: e18("30000000000000000"),
    currentUtilization: e18("500000000000000000"),
  },
};

test("TVL is converted to dollars", () => {
  const stats = toPoolStats(45_000_000n, 8, "WBTC", market); // 0.45 WBTC
  expect(stats.tvl).toBe("$22.50K");
  expect(stats.tvlUsd).toBeCloseTo(22_500, 6);
  expect(stats.apy).toBe("1.50%");
  expect(stats.priceUsd).toBeCloseTo(50_000, 6);
});

test("without a price the token is named, with no dollar sign", () => {
  expect(toPoolStats(45_000_000n, 8, "WBTC").tvl).toBe("0.4500 WBTC");
});

test("failed reads show unknown, never an estimate", () => {
  const stats = toPoolStats(null, 8, "WBTC");
  for (const v of [stats.apy, stats.borrowAPY, stats.tvl, stats.utilization]) expect(v).toBe("—");
  expect(stats.apyPct).toBeNull();
});

test("a real zero APY is shown as zero", () => {
  const zero = { ...market, stats: { ...market.stats, supplyApy: e18("0") } };
  expect(toPoolStats(1n, 8, "WBTC", zero).apy).toBe("0.00%");
});

test("the static pool list carries no figures", () => {
  for (const pool of VESU_LENDING_POOLS) expect([pool.apy, pool.tvl]).toEqual(["—", "—"]);
});

test("a reverted transaction throws; a successful one returns its receipt", async () => {
  const account = (receipt: unknown) => ({ waitForTransaction: vi.fn(async () => receipt) });
  await expect(waitForSuccess(account({ execution_status: "REVERTED" }), "0x1")).rejects.toThrow(/reverted/);
  await expect(waitForSuccess(account({ value: { execution_status: "REVERTED" } }), "0x1")).rejects.toThrow();
  const ok = account({ execution_status: "SUCCEEDED" });
  await expect(waitForSuccess(ok, "0x2", { retries: 1 })).resolves.toEqual({ execution_status: "SUCCEEDED" });
  expect(ok.waitForTransaction).toHaveBeenCalledWith("0x2", { retries: 1 });
});

test("a submitted transaction is success, pending or a thrown revert", async () => {
  const account = (impl: () => Promise<unknown>) => ({ waitForTransaction: vi.fn(impl) });
  await expect(confirmSubmitted(account(async () => ({ execution_status: "SUCCEEDED" })), "0x1")).resolves.toBe("success");
  await expect(
    confirmSubmitted(account(async () => { throw new Error("waitForTransaction timed-out"); }), "0x1")
  ).resolves.toBe("pending");
  await expect(confirmSubmitted(account(async () => ({ execution_status: "REVERTED" })), "0x1")).rejects.toThrow(/reverted/);
});

test("the Troves fallback shows no figures", async () => {
  vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
  const stale = { id: "x", apy: 0.62, tvlUsd: 432_000, contract: [] } as never;
  const [strategy] = await fetchTrovesStrategies([stale]);
  expect([strategy.apy, strategy.tvlUsd]).toEqual([null, null]);
  vi.unstubAllGlobals();
});

test("positions are valued at each asset's live price", () => {
  const pools = [
    { vTokenAddress: "0xAA", priceUsd: 50_000 },
    { vTokenAddress: "0xbb", priceUsd: 1 },
    { vTokenAddress: "0xcc", priceUsd: null },
  ];
  expect(valueHoldings([{ vTokenAddress: "0xaa", amount: 0.5 }, { vTokenAddress: "0xbb", amount: 100 }], pools)).toBe(25_100);
  expect(valueHoldings([], pools)).toBe(0);
  // One unpriced holding makes the total unknown rather than understated.
  expect(valueHoldings([{ vTokenAddress: "0xbb", amount: 100 }, { vTokenAddress: "0xcc", amount: 1 }], pools)).toBeNull();
  expect(valueHoldings([{ vTokenAddress: "0xaa", amount: 1 }], [])).toBeNull();
});
