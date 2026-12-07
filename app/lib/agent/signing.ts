// Checks made in the browser around the moment of signing.
import type { Plan } from "./types";

function sameAccount(a: string, b: string): boolean {
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

/** Why this plan must not be signed now, or null when it may be. */
export function signBlocker(
  plan: Plan,
  signerAddress: string | undefined,
  privacyMode: boolean,
  /** When the plan was requested, by this device's clock. */
  requestedAt: number,
  now = Date.now()
): string | null {
  if (privacyMode) return "Private mode is on and this would be a public transaction.";
  // The wallet signs with its active account, but the plan names the receiver.
  // After an account switch, signing would pay one account's funds to another.
  if (!signerAddress || !sameAccount(signerAddress, plan.userAddress)) {
    return "The wallet account changed. Review the plan again.";
  }
  if (now - requestedAt > plan.ttlSeconds * 1000) return "Plan expired. Review it again.";
  return null;
}

/** A reverted transaction is still "accepted on L2", so check execution too. */
export function executionSucceeded(receipt: unknown): boolean {
  const r = receipt as { execution_status?: string; value?: { execution_status?: string } } | null;
  return (r?.execution_status ?? r?.value?.execution_status) === "SUCCEEDED";
}
