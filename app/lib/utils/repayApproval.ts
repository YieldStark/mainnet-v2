import { computeRepayDebtDelta } from "~/lib/services/vesu";

/**
 * How much the pool must be allowed to take for a repayment. A full repayment
 * takes the debt as it stands when it lands, interest included, so it gets a 1%
 * margin over what the page last read; anything else is exactly the amount.
 */
export function repayApproval(
  position: { debtRaw: bigint; nominalDebtRaw: bigint } | null | undefined,
  repayRaw: bigint
): bigint {
  // computeRepayDebtDelta sends nominal debt only when repaying everything.
  const full = computeRepayDebtDelta(position, repayRaw).debtDelta !== -repayRaw;
  if (!full || !position) return repayRaw;
  const owed = position.debtRaw > repayRaw ? position.debtRaw : repayRaw;
  return (owed * 101n) / 100n + 1n;
}
