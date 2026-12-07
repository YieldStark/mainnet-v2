interface Waiter {
  waitForTransaction: (hash: string, options?: any) => Promise<any>;
}

export class RevertedError extends Error {
  constructor() {
    // Callers match on words such as "timeout" and "balance"; avoid them here.
    super("Transaction reverted on-chain. Check the explorer for details.");
  }
}

/**
 * waitForTransaction resolves for a reverted transaction too, because it is
 * still accepted on L2. This throws in that case, so callers cannot report or
 * record a revert as a success.
 */
export async function waitForSuccess(account: Waiter, hash: string, options?: unknown) {
  const receipt = await account.waitForTransaction(hash, options);
  if ((receipt?.execution_status ?? receipt?.value?.execution_status) === "REVERTED") {
    throw new RevertedError();
  }
  return receipt;
}

/**
 * For a transaction already submitted: "success" once confirmed, "pending" if
 * confirmation could not be obtained. Throws only when it reverted.
 */
export async function confirmSubmitted(
  account: unknown,
  hash: string
): Promise<"success" | "pending"> {
  try {
    await waitForSuccess(account as Waiter, hash, {
      retryInterval: 5000,
      retries: 36, // about three minutes
      successStates: ["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"],
    });
    return "success";
  } catch (error) {
    if (error instanceof RevertedError) throw error;
    return "pending";
  }
}
