import type { Address, Hex } from "viem";
import { getPublicClient, sendTransaction, switchChain } from "wagmi/actions";
import { base, wagmiConfig } from "./config";
import type { Step } from "./plan";

/** Submitted, but we could not see the result. It may still succeed. */
export class PendingError extends Error {
  constructor(readonly hash: Hex) {
    super("The transaction was sent but is not confirmed yet.");
  }
}

export interface Chain {
  simulate: (account: Address, step: Step) => Promise<void>;
  send: (account: Address, step: Step) => Promise<Hex>;
  /** Resolves with the hash that confirmed, which differs after a speed-up. */
  confirm: (hash: Hex) => Promise<Hex>;
}

export const walletChain: Chain = {
  async simulate(account, step) {
    await getPublicClient(wagmiConfig, { chainId: base.id })!.call({
      account,
      to: step.to,
      data: step.data,
      value: step.value,
    });
  },
  async send(account, step) {
    await switchChain(wagmiConfig, { chainId: base.id });
    // Naming the account makes a wallet that has since switched refuse.
    return sendTransaction(wagmiConfig, {
      account,
      chainId: base.id,
      to: step.to,
      data: step.data,
      value: step.value,
    });
  },
  async confirm(hash) {
    let replaced: string | undefined;
    let receipt;
    try {
      // viem's own wait returns a failed receipt instead of throwing, so
      // anything thrown here means we do not know the outcome.
      receipt = await getPublicClient(wagmiConfig, { chainId: base.id })!.waitForTransactionReceipt({
        hash,
        timeout: 120_000,
        onReplaced: (r) => {
          replaced = r.reason;
        },
      });
    } catch (error) {
      console.error("Could not confirm on Base:", error);
      throw new PendingError(hash);
    }
    if (replaced === "cancelled" || replaced === "replaced") {
      throw new Error("The transaction was cancelled or replaced in your wallet.");
    }
    if (receipt.status !== "success") throw new Error("The transaction failed on Base.");
    return receipt.transactionHash;
  },
};

/** A node may not have seen the previous step yet, so try a few times. */
async function check(chain: Chain, account: Address, step: Step, delayMs: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await chain.simulate(account, step);
    } catch (error) {
      if (attempt === 3) {
        const reason = (error as { shortMessage?: string }).shortMessage ?? (error as Error).message;
        throw new Error(`${step.label} would fail: ${reason}`);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/** Signs the steps in order, each only after the one before has succeeded. */
export async function runSteps(
  account: Address,
  steps: Step[],
  onStep: (step: Step, index: number) => void,
  chain: Chain = walletChain,
  delayMs = 1_500
): Promise<Hex> {
  let hash: Hex = "0x";
  for (const [index, step] of steps.entries()) {
    onStep(step, index);
    await check(chain, account, step, delayMs);
    hash = await chain.confirm(await chain.send(account, step));
  }
  return hash;
}
