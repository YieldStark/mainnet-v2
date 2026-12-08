import { decodeFunctionData, erc20Abi, erc4626Abi, type Address } from "viem";
import { Attribution } from "ox/erc8021";
import { expect, test } from "vitest";
import { BASE_VAULTS, WETH, builderSuffix } from "~/lib/base/config";
import { PendingError, isRunning, runSteps, type Chain } from "~/lib/base/execute";
import { annualise } from "~/lib/base/yields";
import { depositRoom, planDeposit, planUnwrap, planWithdraw, wethAbi, type Step, type VaultState } from "~/lib/base/plan";
import { chainForPath } from "~/lib/chains";

const ME: Address = "0x1111111111111111111111111111111111111111";
const usdc = BASE_VAULTS.find((v) => v.id === "gauntlet-usdc-prime")!;
const eth = BASE_VAULTS.find((v) => v.asset.symbol === "WETH")!;

const state = (over: Partial<VaultState> = {}): VaultState => ({
  walletAsset: 500_000_000n,
  walletEth: 10n ** 18n,
  allowance: 0n,
  shares: 0n,
  assets: 0n,
  maxDeposit: 10n ** 30n,
  maxWithdraw: 0n,
  ...over,
});

const decode = (step: Step, abi: typeof erc20Abi | typeof erc4626Abi | typeof wethAbi) =>
  decodeFunctionData({ abi: abi as typeof erc4626Abi, data: step.data });

test("a deposit approves exactly the amount, then deposits to the same wallet", () => {
  const [approve, deposit, extra] = planDeposit(usdc, "25.5", ME, state(), undefined);
  expect(extra).toBeUndefined();
  expect(approve.to).toBe(usdc.asset.address);
  expect(decode(approve, erc20Abi)).toMatchObject({ functionName: "approve", args: [usdc.address, 25_500_000n] });
  expect(deposit.to).toBe(usdc.address);
  expect(decode(deposit, erc4626Abi)).toMatchObject({ functionName: "deposit", args: [25_500_000n, ME] });
  expect([approve.value, deposit.value]).toEqual([0n, 0n]);
});

test("no approval is asked for when one is already large enough", () => {
  expect(planDeposit(usdc, "5", ME, state({ allowance: 5_000_000n }), undefined)).toHaveLength(1);
});

test("the beta limit counts what is already in the vault", () => {
  const held = state({ assets: 999_000_000n, walletAsset: 10n ** 12n });
  expect(depositRoom(usdc, held)).toBe(1_000_000n);
  expect(() => planDeposit(usdc, "1.000001", ME, held, undefined)).toThrow(/up to 1 USDC/);
  expect(planDeposit(usdc, "1", ME, held, undefined)).toHaveLength(2);
  expect(depositRoom(usdc, state({ assets: 2_000_000_000n }))).toBe(0n);
});

test("bad amounts and short balances are refused before signing", () => {
  expect(() => planDeposit(usdc, "1.0000001", ME, state(), undefined)).toThrow(/decimal places/);
  expect(() => planDeposit(usdc, "0", ME, state(), undefined)).toThrow();
  expect(() => planDeposit(usdc, "-1", ME, state(), undefined)).toThrow();
  expect(() => planDeposit(usdc, "600", ME, state(), undefined)).toThrow(/Not enough USDC/);
});

test("ETH is wrapped only for what is missing, keeping gas money back", () => {
  const holding = state({ walletAsset: 3n * 10n ** 16n, walletEth: 10n ** 18n });
  const [wrap, approve, deposit] = planDeposit(eth, "0.1", ME, holding, undefined);
  expect(wrap).toMatchObject({ to: WETH, value: 7n * 10n ** 16n });
  expect(decode(wrap, wethAbi).functionName).toBe("deposit");
  expect(decode(approve, erc20Abi).args).toEqual([eth.address, 10n ** 17n]);
  expect(deposit.to).toBe(eth.address);
  expect(() => planDeposit(eth, "0.1", ME, state({ walletAsset: 0n, walletEth: 10n ** 17n }), undefined)).toThrow(
    /Not enough/
  );
});

test("withdraw all redeems shares; a short vault pays what it can", () => {
  // What mainnet reports: able to pay the position, give or take a rounding unit.
  const full = state({ shares: 77n, assets: 9_000_000n, maxWithdraw: 8_999_999n });
  expect(decode(planWithdraw(usdc, "max", ME, full, undefined)[0], erc4626Abi)).toMatchObject({
    functionName: "redeem",
    args: [77n, ME, ME],
  });
  const short = state({ shares: 77n, assets: 9_000_000n, maxWithdraw: 4_000_000n });
  expect(decode(planWithdraw(usdc, "max", ME, short, undefined)[0], erc4626Abi)).toMatchObject({
    functionName: "withdraw",
    args: [4_000_000n, ME, ME],
  });
  expect(() => planWithdraw(usdc, "5", ME, short, undefined)).toThrow(/up to 4 USDC/);
  // 0.01 WETH, short by a second's interest: still everything.
  const accrued = state({ shares: 77n, assets: 10n ** 16n + 5_000_000_000n, maxWithdraw: 10n ** 16n });
  expect(decode(planWithdraw(eth, "max", ME, accrued, undefined)[0], erc4626Abi).functionName).toBe("redeem");
  expect(() => planWithdraw(usdc, "1", ME, state(), undefined)).toThrow(/nothing/);
});

test("every transaction carries the Builder Code once one is set", () => {
  const suffix = builderSuffix("bc_test123")!;
  const full = state({ walletAsset: 0n, shares: 5n, assets: 5n, maxWithdraw: 5n });
  const all = [
    ...planDeposit(eth, "0.1", ME, full, suffix),
    ...planWithdraw(eth, "max", ME, full, suffix),
    ...planUnwrap(1n, suffix),
  ];
  expect(all).toHaveLength(5);
  for (const step of all) {
    expect(step.data.endsWith(suffix.slice(2))).toBe(true);
    expect(Attribution.fromData(step.data)?.codes).toEqual(["bc_test123"]);
  }
  expect(builderSuffix("  ")).toBeUndefined();
});

function fakeChain(over: Partial<Chain> = {}) {
  const log: string[] = [];
  const chain: Chain = {
    simulate: async (_, s) => void log.push(`check ${s.label}`),
    send: async (_, s) => {
      log.push(`send ${s.label}`);
      return "0xaa";
    },
    confirm: async (hash) => {
      log.push("confirmed");
      return hash;
    },
    settled: async () => true,
    ...over,
  };
  return { chain, log };
}

const steps = planDeposit(usdc, "1", ME, state(), undefined);

test("each step waits for the one before to confirm", async () => {
  const { chain, log } = fakeChain();
  await runSteps(ME, steps, () => {}, chain, 0);
  expect(log).toEqual([
    "check Approve 1 USDC",
    "send Approve 1 USDC",
    "confirmed",
    "check Deposit 1 USDC",
    "send Deposit 1 USDC",
    "confirmed",
  ]);
});

test("nothing more is signed after a failure or an unconfirmed step", async () => {
  const failing = fakeChain({
    simulate: async () => {
      throw new Error("execution reverted");
    },
  });
  await expect(runSteps(ME, steps, () => {}, failing.chain, 0)).rejects.toThrow(/Approve 1 USDC would fail/);
  expect(failing.log).toEqual([]);

  const slow = fakeChain({
    confirm: async (hash) => {
      throw new PendingError(hash);
    },
  });
  await expect(runSteps(ME, steps, () => {}, slow.chain, 0)).rejects.toBeInstanceOf(PendingError);
  expect(slow.log.filter((l) => l.startsWith("send"))).toEqual(["send Approve 1 USDC"]);
});

test("a second run is refused while one is in progress", async () => {
  let release!: () => void;
  const held = fakeChain({ confirm: (hash) => new Promise((resolve) => (release = () => resolve(hash))) });
  const one = steps.slice(1);
  const first = runSteps(ME, one, () => {}, held.chain, 0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(isRunning()).toBe(true);
  await expect(runSteps(ME, one, () => {}, fakeChain().chain, 0)).rejects.toThrow(/still in progress/);
  release();
  await first;
  expect(isRunning()).toBe(false);
});

test("nothing new is signed while an earlier transaction is unconfirmed", async () => {
  const other: Address = "0x2222222222222222222222222222222222222222";
  const slow = fakeChain({
    confirm: async (hash) => {
      throw new PendingError(hash);
    },
  });
  await expect(runSteps(other, steps, () => {}, slow.chain, 0)).rejects.toBeInstanceOf(PendingError);
  const again = fakeChain({ settled: async () => false });
  await expect(runSteps(other, steps, () => {}, again.chain, 0)).rejects.toBeInstanceOf(PendingError);
  expect(again.log).toEqual([]);
  const later = fakeChain();
  await runSteps(other, steps, () => {}, later.chain, 0);
  expect(later.log).toContain("send Deposit 1 USDC");
});

test("a week of share-price growth becomes an annual rate", () => {
  expect(annualise(1_001n, 1_000n, 7 * 86_400)).toBeCloseTo(1.001 ** (365 / 7) - 1, 10);
  expect(annualise(1_001n, 1_000n, 3_600)).toBeNull();
  expect(annualise(1_001n, 0n, 7 * 86_400)).toBeNull();
});

test("the address bar decides which chain is shown", () => {
  expect(chainForPath("/base")).toBe("base");
  expect(chainForPath("/base/history")).toBe("base");
  expect(chainForPath("/dashboard/yield")).toBe("starknet");
  expect(chainForPath("/basement")).toBe("starknet");
});
