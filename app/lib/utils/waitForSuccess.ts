interface Waiter {
  waitForTransaction: (hash: string, options?: any) => Promise<any>;
}

/**
 * waitForTransaction resolves for a reverted transaction too, because it is
 * still accepted on L2. This throws in that case, so callers cannot report or
 * record a revert as a success.
 */
export async function waitForSuccess(account: Waiter, hash: string, options?: unknown) {
  const receipt = await account.waitForTransaction(hash, options);
  if ((receipt?.execution_status ?? receipt?.value?.execution_status) === "REVERTED") {
    // Callers match on words such as "timeout" and "balance"; avoid them here.
    throw new Error("Transaction reverted on-chain. Check the explorer for details.");
  }
  return receipt;
}
