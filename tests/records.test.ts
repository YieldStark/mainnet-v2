import { hash } from "starknet";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { verifyLoan, verifySwap, verifyVaultFlow } from "~/lib/server/records.server";
import { rateLimit } from "~/lib/server/rateLimit.server";
import { moved, readTransaction, type ChainTx } from "~/lib/server/verifyTx.server";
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
const tx = (events: ChainTx["events"], sender = USER): ChainTx => ({
  blockNumber: 7,
  sender: BigInt(sender),
  feeRaw: 5n,
  events,
});
const reads = (t: ChainTx) => async () => t;
const deposit = { transactionHash: "0xabc", userAddress: USER, tokenAddress: usdc.assetAddress };
const depositTx = tx([transfer(usdc.assetAddress, USER, usdc.vTokenAddress, 25_000_000n)]);

beforeEach(() => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ "wrapped-bitcoin": { usd: 50_000 }, "usd-coin": { usd: 1 }, starknet: { usd: 0.5 } })
  );
});
afterEach(() => vi.unstubAllGlobals());

test("a record takes its amount and value from the chain, not the caller", async () => {
  const saved = await verifyVaultFlow(
    { ...deposit, amountRaw: "999999999999", amountUsd: 1e9, decimals: 0 },
    "out",
    reads(depositTx)
  );
  expect(saved).toMatchObject({ amountRaw: "25000000", usd: 25, blockNumber: 7, tokenSymbol: "USDC" });
});

test("made-up deposits are refused", async () => {
  await expect(verifyVaultFlow({ ...deposit, userAddress: OTHER }, "out", reads(depositTx))).rejects.toThrow(/moved none/);
  await expect(verifyVaultFlow(deposit, "in", reads(depositTx))).rejects.toThrow(/moved none/);
  const elsewhere = tx([transfer(usdc.assetAddress, USER, OTHER, 1n)]);
  await expect(verifyVaultFlow(deposit, "out", reads(elsewhere))).rejects.toThrow(/supported vault/);
  await expect(verifyVaultFlow({ ...deposit, userAddress: "x' OR '1'='1" }, "out", reads(depositTx))).rejects.toThrow(/Invalid/);
});

test("a two-token deposit is saved with both values", async () => {
  const lp = tx([
    transfer(wbtc.assetAddress, USER, usdc.vTokenAddress, 100_000n),
    transfer(usdc.assetAddress, USER, usdc.vTokenAddress, 25_000_000n),
  ]);
  const saved = await verifyVaultFlow(
    { ...deposit, tokenAddress: wbtc.assetAddress, secondTokenAddress: usdc.assetAddress },
    "out",
    reads(lp)
  );
  expect(saved).toMatchObject({ amountRaw: "100000", usd: 75, tokenSymbol: "WBTC/USDC" });
});

test("only swaps carrying this app's fee are saved", async () => {
  const body = { transactionHash: "0xabc", userAddress: USER, tokenIn: usdc.assetAddress, tokenOut: wbtc.assetAddress };
  const trade = [
    transfer(usdc.assetAddress, USER, OTHER, 10_000_000n),
    transfer(wbtc.assetAddress, OTHER, USER, 20_000n),
  ];
  await expect(verifySwap(body, reads(tx(trade)))).rejects.toThrow(/through this app/);
  const fee = transfer(usdc.assetAddress, OTHER, INTEGRATOR_FEE_RECIPIENT, 1n);
  expect(await verifySwap(body, reads(tx([...trade, fee])))).toMatchObject({ amountIn: "10000000", amountOut: "20000", usd: 10 });
});

test("the network fee is not counted as part of a trade", () => {
  const strk = "0x4718";
  const t = tx([transfer(strk, USER, OTHER, 100n), transfer(strk, USER, OTHER, 5n)]);
  expect(moved(t, BigInt(strk), BigInt(USER), "out", BigInt(strk))).toBe(100n);
});

test("a loan record needs the pool and the user", async () => {
  const pool = VESU_CONTRACTS.PRIME;
  const body = { transactionHash: "0xabc", userAddress: USER, poolAddress: pool, amount: "1 WBTC" };
  const used = tx([{ from_address: pool, keys: ["0x1", hex(USER)], data: [] }], OTHER); // relayed
  expect(await verifyLoan(body, reads(used))).toMatchObject({ amount: "1 WBTC" });
  await expect(verifyLoan(body, reads(depositTx))).rejects.toThrow(/did not use/);
  await expect(verifyLoan({ ...body, poolAddress: "0x5" }, reads(used))).rejects.toThrow(/Unsupported/);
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
