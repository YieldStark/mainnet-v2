import { hash } from "starknet";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AVNU_EXCHANGE, EKUBO_POSITIONS, verifyLoan, verifySwap, verifyVaultFlow } from "~/lib/server/records.server";
import { rateLimit } from "~/lib/server/rateLimit.server";
import { readTransaction, type ChainTx } from "~/lib/server/verifyTx.server";
import { VESU_CONTRACTS, VESU_LENDING_POOLS } from "~/lib/services/vesu";
import { INTEGRATOR_FEE_RECIPIENT } from "~/lib/utils/integrator";
import { repayApproval } from "~/lib/utils/repayApproval";
import { isTimeout } from "~/lib/utils/timeouts";

const TRANSFER = hash.getSelectorFromName("Transfer");
const hex = (v: bigint | string) => "0x" + BigInt(v).toString(16);
const usdc = VESU_LENDING_POOLS.find((p) => p.id === "vesu-usdc-core")!;
const wbtc = VESU_LENDING_POOLS.find((p) => p.id === "vesu-wbtc-core")!;
const USER = "0x123";
const OTHER = "0x999";

const transfer = (token: string, from: string, to: string, amount: bigint) => ({
  from_address: token,
  keys: [TRANSFER, hex(from), hex(to)],
  data: [hex(amount), "0x0"],
});
const MINED = new Date("2026-01-02T03:04:05Z");
const tx = (events: ChainTx["events"]): ChainTx => ({ blockNumber: 7, timestamp: MINED, events });
const emits = (from: string) => ({ from_address: from, keys: ["0x1"], data: [] });
const reads = (t: ChainTx) => async () => t;
const deposit = { transactionHash: "0xabc", userAddress: USER, tokenAddress: usdc.assetAddress };
const depositTx = tx([
  transfer(usdc.assetAddress, USER, usdc.vTokenAddress, 25_000_000n),
  emits(usdc.vTokenAddress),
]);

beforeEach(() => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ "wrapped-bitcoin": { usd: 50_000 }, "usd-coin": { usd: 1 }, starknet: { usd: 0.5 } })
  );
});
afterEach(() => vi.unstubAllGlobals());

test("a record takes amount, value and time from the chain, not the caller", async () => {
  const saved = await verifyVaultFlow(
    { ...deposit, amountRaw: "999999999999", amountUsd: 1e9, decimals: 0 },
    "out",
    reads(depositTx)
  );
  expect(saved).toMatchObject({ amountRaw: "25000000", usd: 25, timestamp: MINED, tokenSymbol: "USDC" });
});

test("one transaction has one spelling, so it cannot be saved twice", async () => {
  const saved = await verifyVaultFlow(
    { ...deposit, transactionHash: "0x000ABC", userAddress: "0x000123" },
    "out",
    reads(depositTx)
  );
  expect(saved).toMatchObject({ transactionHash: "0xabc", userAddress: "0x123" });
});

test("made-up deposits are refused", async () => {
  const refused = (body: object, t = depositTx, direction: "in" | "out" = "out") =>
    expect(verifyVaultFlow({ ...deposit, ...body }, direction, reads(t))).rejects.toThrow();
  await refused({ userAddress: OTHER });
  await refused({}, depositTx, "in");
  await refused({ userAddress: "x' OR '1'='1" });
  await refused({ userAddress: usdc.vTokenAddress }); // a protocol contract
  await refused({ tokenAddress: usdc.vTokenAddress }); // the share token
  // A large transfer elsewhere next to a vault call is not a deposit.
  await refused({}, tx([transfer(usdc.assetAddress, USER, OTHER, 10n ** 12n), emits(usdc.vTokenAddress)]));
  await refused({}, tx([transfer(usdc.assetAddress, USER, USER, 10n ** 12n), emits(usdc.vTokenAddress)]));
});

test("a two-token deposit is saved net of the refund", async () => {
  const strategy = "0x076101c3bed33e60a8ea77dbcb6da5b82d5ec7cf4d7e57d1a98d2aa3ee08d0c8";
  const usdcNew = usdc.assetAddress;
  const vault = (await import("~/providers/strategies.json")).default.strategies.find(
    (s: any) => s.id === "ekubo_cl_wbtcusdc_v2"
  )!.contract[0].address;
  expect(BigInt(vault) >> 220n).toBe(BigInt(strategy) >> 220n);
  const lp = tx([
    transfer(wbtc.assetAddress, USER, EKUBO_POSITIONS, 100_000n),
    transfer(usdcNew, USER, EKUBO_POSITIONS, 25_000_000n),
    transfer(wbtc.assetAddress, EKUBO_POSITIONS, USER, 40_000n),
    emits(vault),
  ]);
  const saved = await verifyVaultFlow(
    { ...deposit, tokenAddress: wbtc.assetAddress, secondTokenAddress: usdcNew },
    "out",
    reads(lp)
  );
  expect(saved).toMatchObject({ amountRaw: "60000", usd: 55, tokenSymbol: "WBTC/USDC" });
});

test("only swaps this app made through AVNU are saved", async () => {
  const body = { transactionHash: "0xabc", userAddress: USER, tokenIn: usdc.assetAddress, tokenOut: wbtc.assetAddress };
  const trade = [
    transfer(usdc.assetAddress, USER, AVNU_EXCHANGE, 10_000_000n),
    transfer(wbtc.assetAddress, AVNU_EXCHANGE, USER, 20_000n),
  ];
  const fee = transfer(usdc.assetAddress, AVNU_EXCHANGE, INTEGRATOR_FEE_RECIPIENT, 1n);
  await expect(verifySwap(body, reads(tx(trade)))).rejects.toThrow(/through this app/);
  const selfDealt = [transfer(usdc.assetAddress, USER, OTHER, 10n ** 12n), transfer(wbtc.assetAddress, OTHER, USER, 1n), fee];
  await expect(verifySwap(body, reads(tx(selfDealt)))).rejects.toThrow(/did not make/);
  await expect(verifySwap({ ...body, tokenOut: body.tokenIn }, reads(tx([...trade, fee])))).rejects.toThrow(/different/);
  expect(await verifySwap(body, reads(tx([...trade, fee])))).toMatchObject({ amountIn: "10000000", amountOut: "20000", usd: 10 });
});

test("a loan record is read from the pool's own event", async () => {
  const pool = VESU_CONTRACTS.PRIME;
  const delta = (v: bigint) => [hex(v < 0n ? -v : v), "0x0", v < 0n ? "0x1" : "0x0"];
  const change = (collateral: bigint, debt: bigint) =>
    tx([{
      from_address: pool,
      keys: [hash.getSelectorFromName("ModifyPosition"), wbtc.assetAddress, usdc.assetAddress, hex(USER)],
      data: [...delta(collateral), ...delta(collateral), ...delta(debt), ...delta(debt)],
    }]);
  const body = { transactionHash: "0xabc", userAddress: USER, poolAddress: pool, action: "borrow", amount: "1000000 WBTC" };

  expect(await verifyLoan(body, reads(change(100_000n, 5_500_000n)))).toMatchObject({
    amount: "5.5 USDC", usd: 5.5, collateralRaw: "100000", collateralSymbol: "WBTC",
  });
  // A plain supply is not a borrow, and neither is someone else's position.
  await expect(verifyLoan(body, reads(change(100_000n, 0n)))).rejects.toThrow(/did not do this/);
  await expect(verifyLoan({ ...body, userAddress: OTHER }, reads(change(1n, 1n)))).rejects.toThrow(/did not do this/);
  await expect(verifyLoan({ ...body, action: "toString" }, reads(change(1n, 1n)))).rejects.toThrow(/Invalid/);
});

test("reverted and unknown transactions are refused", async () => {
  const reverted = async () => ({ execution_status: "REVERTED" });
  await expect(readTransaction("0x1", reverted, 0)).rejects.toThrow(/did not succeed/);
  const missing = async () => {
    throw new Error("Transaction hash not found");
  };
  await expect(readTransaction("0x1", missing, 0)).rejects.toThrow(/not found on-chain/);
  // Impossible values are refused without asking any node.
  await expect(readTransaction("0x" + "a1".repeat(32), missing, 0)).rejects.toThrow(/Invalid/);
});

test("a client calling too often is limited", () => {
  const request = new Request("http://x", { headers: { "x-real-ip": "1.2.3.4" } });
  expect(rateLimit(request, "t", 2)).toBeNull();
  expect(rateLimit(request, "t", 2)).toBeNull();
  expect(rateLimit(request, "t", 2)!.status).toBe(429);
});

test("repayment approvals are bounded", () => {
  const position = { debtRaw: 1_000n, nominalDebtRaw: 900n };
  expect(repayApproval(position, 400n)).toBe(400n); // partial
  expect(repayApproval(position, 1_000n)).toBe(1_011n); // everything, plus interest margin
  expect(repayApproval(null, 400n)).toBe(400n);
});

test("both spellings of a timeout are recognised", () => {
  expect(isTimeout(new Error("waitForTransaction timed-out with retries 36"))).toBe(true);
  expect(isTimeout(new Error("Wallet Timeout"))).toBe(true);
  expect(isTimeout(new Error("Transaction reverted on-chain."))).toBe(false);
});
