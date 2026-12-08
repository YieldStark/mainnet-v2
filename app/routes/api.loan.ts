import type { Route } from "./+types/api.loan";
import { query } from "~/lib/db";
import { recordRequest } from "~/lib/server/recordRequest.server";
import { verifyLoan } from "~/lib/server/records.server";

export function action({ request }: Route.ActionArgs) {
  return recordRequest(request, "loan", async (body) => {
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
        v.transactionHash, v.blockNumber, v.timestamp, v.userAddress,
        body.action, v.poolAddress, v.poolLabel,
        v.collateralSymbol, v.debtSymbol,
        v.collateralRaw, v.debtRaw,
        v.amount, v.usd, "completed",
      ]
    );
    return result.rows[0]?.id;
  });
}
