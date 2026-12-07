const SIGNING = new Set(["execute", "executeWithProof", "strk20InvokeTransaction"]);

/**
 * The wallet, tied to the account it has now. A wallet object follows the
 * user's account switches, but a flow that waits between two signatures keeps
 * the first account as receiver: without this, one account could pay and
 * another receive the shares.
 */
export function pinAccount<T extends { address: string }>(wallet: T): T {
  const pinned = wallet.address;
  return new Proxy(wallet, {
    get(target, prop) {
      if (prop === "address") return pinned;
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (SIGNING.has(String(prop)) && BigInt(target.address) !== BigInt(pinned)) {
          throw new Error("Your wallet account changed, so nothing was sent. Start again.");
        }
        return value.apply(target, args);
      };
    },
  });
}
