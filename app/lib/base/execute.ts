import type { Address, Hex } from "viem";
import { getAccount, getPublicClient, sendTransaction, switchChain } from "wagmi/actions";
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
  /** Whether an earlier transaction has landed, successfully or not. */
  settled: (hash: Hex) => Promise<boolean>;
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
    // A wallet will still sign for an account it is no longer showing, so check.
    if (getAccount(wagmiConfig).address !== account) {
      throw new Error("Your wallet account changed. Nothing more was sent.");
    }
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
  async settled(hash) {
    try {
      await getPublicClient(wagmiConfig, { chainId: base.id })!.getTransactionReceipt({ hash });
      return true;
    } catch {
      return false;
    }
  },
};

// Kept outside the page: a run carries on if the user navigates away, so the
// page that comes back must still see it.
let running = false;
const listeners = new Set<() => void>();
const unconfirmed = new Map<Address, { hash: Hex; at: number }>();
/** A transaction replaced or dropped never gets a receipt; stop waiting then. */
const GIVE_UP_MS = 10 * 60_000;

export const isRunning = () => running;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function setRunning(value: boolean) {
  running = value;
  listeners.forEach((listener) => listener());
}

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
  if (running) throw new Error("Another transaction is still in progress.");
  setRunning(true);
  try {
    const earlier = unconfirmed.get(account);
    if (earlier && Date.now() - earlier.at < GIVE_UP_MS && !(await chain.settled(earlier.hash))) {
      throw new PendingError(earlier.hash);
    }
    unconfirmed.delete(account);

    let hash: Hex = "0x";
    for (const [index, step] of steps.entries()) {
      onStep(step, index);
      await check(chain, account, step, delayMs);
      hash = await chain.confirm(await chain.send(account, step));
    }
    return hash;
  } catch (error) {
    if (error instanceof PendingError && !unconfirmed.has(account)) {
      unconfirmed.set(account, { hash: error.hash, at: Date.now() });
    }
    throw error;
  } finally {
    setRunning(false);
  }
}
