import type { Route } from "./+types/api.withdraw";
import { query } from "~/lib/db";
import { recordRequest } from "~/lib/server/recordRequest.server";
import { text, verifyVaultFlow } from "~/lib/server/records.server";

export function action({ request }: Route.ActionArgs) {
  return recordRequest(request, "withdrawal", async (body) => {
    const v = await verifyVaultFlow(body, "in");
    const result = await query(
      `INSERT INTO app_db.withdrawals (
        transaction_hash, block_number, timestamp, user_address,
        token_address, token_symbol, amount_raw,
        amount_wbtc, amount_usd, amount_strk,
        status, pool_address
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT (transaction_hash) DO NOTHING
      RETURNING id`,
      [
        body.transactionHash, v.blockNumber, new Date(), body.userAddress,
        v.tokenAddress, v.tokenSymbol, v.amountRaw,
        v.wbtc, v.usd, v.strk,
        "completed", text(body.poolAddress, 66),
      ]
    );
    return result.rows[0]?.id;
  });
}
