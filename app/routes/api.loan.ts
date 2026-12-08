import type { Route } from "./+types/api.loan";
import { query } from "~/lib/db";
import { recordRequest } from "~/lib/server/recordRequest.server";
import { verifyLoan } from "~/lib/server/records.server";
import { VerificationError } from "~/lib/server/verifyTx.server";

const VALID_ACTIONS = new Set(["borrow", "repay", "withdraw_collateral"]);

export function action({ request }: Route.ActionArgs) {
  return recordRequest(request, "loan", async (body) => {
    if (!VALID_ACTIONS.has(body.action)) {
      throw new VerificationError("Invalid loan action", 400);
    }
    const v = await verifyLoan(body);
    const result = await query(
      `INSERT INTO app_db.loans (
        transaction_hash, block_number, timestamp, user_address,
        action, pool_address, pool_label,
        collateral_symbol, debt_symbol,
        collateral_amount_raw, debt_amount_raw,
        amount, amount_usd, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      ON CONFLICT (transaction_hash) DO NOTHING
      RETURNING id`,
      [
        body.transactionHash, v.blockNumber, new Date(), body.userAddress,
        body.action, body.poolAddress, v.poolLabel,
        v.collateralSymbol, v.debtSymbol,
        null, null,
        v.amount, null, "completed",
      ]
    );
    return result.rows[0]?.id;
  });
}
