// Turns "deposit 5 USDC" into the exact transactions to sign. Pure, so every
// call and amount can be tested without a wallet.
import { concat, encodeFunctionData, erc20Abi, erc4626Abi, parseAbi, type Address, type Hex } from "viem";
import { fromRaw, toRaw } from "~/lib/agent/amount";
import { WETH, builderSuffix, type BaseVault } from "./config";

export const wethAbi = parseAbi(["function deposit() payable", "function withdraw(uint256)"]);

export interface Step {
  label: string;
  to: Address;
  data: Hex;
  value: bigint;
}

/** Left unwrapped so the wallet can still pay for gas. */
export const GAS_RESERVE_WEI = 100_000_000_000_000n; // 0.0001 ETH

export interface VaultState {
  /** The vault's asset held by the wallet. */
  walletAsset: bigint;
  walletEth: bigint;
  allowance: bigint;
  shares: bigint;
  /** What the shares are worth, in the asset. */
  assets: bigint;
  maxDeposit: bigint;
  maxWithdraw: bigint;
}

function step(label: string, to: Address, data: Hex, suffix: Hex | undefined, value = 0n): Step {
  return { label, to, data: suffix ? concat([data, suffix]) : data, value };
}

/** How much more this wallet may put into the vault. */
export function depositRoom(vault: BaseVault, state: VaultState): bigint {
  const cap = toRaw(vault.cap, vault.asset.decimals);
  const underCap = cap > state.assets ? cap - state.assets : 0n;
  return underCap < state.maxDeposit ? underCap : state.maxDeposit;
}

export function planDeposit(
  vault: BaseVault,
  amount: string,
  account: Address,
  state: VaultState,
  suffix = builderSuffix()
): Step[] {
  const { symbol, address, decimals } = vault.asset;
  const raw = toRaw(amount, decimals);
  const room = depositRoom(vault, state);
  if (raw > room) {
    throw new Error(
      `You can add up to ${fromRaw(room, decimals)} ${symbol} to this vault (beta limit ${vault.cap} ${symbol}).`
    );
  }

  const steps: Step[] = [];
  const shortfall = raw > state.walletAsset ? raw - state.walletAsset : 0n;
  if (shortfall > 0n) {
    // Only ETH can be turned into the asset on the way in.
    const spare = state.walletEth > GAS_RESERVE_WEI ? state.walletEth - GAS_RESERVE_WEI : 0n;
    if (address !== WETH || shortfall > spare) throw new Error(`Not enough ${symbol} in your wallet.`);
    const wrap = encodeFunctionData({ abi: wethAbi, functionName: "deposit" });
    steps.push(step("Wrap ETH", WETH, wrap, suffix, shortfall));
  }
  if (state.allowance < raw) {
    const approve = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [vault.address, raw] });
    steps.push(step(`Approve ${amount} ${symbol}`, address, approve, suffix));
  }
  const deposit = encodeFunctionData({ abi: erc4626Abi, functionName: "deposit", args: [raw, account] });
  steps.push(step(`Deposit ${amount} ${symbol}`, vault.address, deposit, suffix));
  return steps;
}

/** `amount` of "max" takes out everything the vault can currently pay. */
export function planWithdraw(
  vault: BaseVault,
  amount: string,
  account: Address,
  state: VaultState,
  suffix = builderSuffix()
): Step[] {
  const { symbol, decimals } = vault.asset;
  if (state.shares === 0n) throw new Error("You have nothing in this vault.");

  // Redeeming the shares leaves nothing behind. Do it whenever the vault can pay
  // the whole position, give or take rounding. (Not by maxRedeem: MetaMorpho
  // rounds that below the share balance even with cash to spare.)
  const rounding = state.assets / 1_000_000n + 2n;
  if (amount === "max" && state.maxWithdraw + rounding >= state.assets) {
    const redeem = encodeFunctionData({
      abi: erc4626Abi,
      functionName: "redeem",
      args: [state.shares, account, account],
    });
    return [step("Withdraw everything", vault.address, redeem, suffix)];
  }

  const raw = amount === "max" ? state.maxWithdraw : toRaw(amount, decimals);
  if (raw === 0n || raw > state.maxWithdraw) {
    throw new Error(`The vault can pay you up to ${fromRaw(state.maxWithdraw, decimals)} ${symbol} right now.`);
  }
  const withdraw = encodeFunctionData({ abi: erc4626Abi, functionName: "withdraw", args: [raw, account, account] });
  return [step(`Withdraw ${fromRaw(raw, decimals)} ${symbol}`, vault.address, withdraw, suffix)];
}

export function planUnwrap(raw: bigint, suffix = builderSuffix()): Step[] {
  const data = encodeFunctionData({ abi: wethAbi, functionName: "withdraw", args: [raw] });
  return [step("Unwrap WETH to ETH", WETH, data, suffix)];
}
