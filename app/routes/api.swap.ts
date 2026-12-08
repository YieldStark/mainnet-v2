import type { Route } from "./+types/api.swap";
import { query } from "~/lib/db";
import { recordRequest } from "~/lib/server/recordRequest.server";
import { text, verifySwap } from "~/lib/server/records.server";

export function action({ request }: Route.ActionArgs) {
  return recordRequest(request, "swap", async (body) => {
    const v = await verifySwap(body);
    const result = await query(
      `INSERT INTO app_db.swaps (
        transaction_hash, block_number, timestamp, user_address,
        token_in, token_out, amount_in, amount_out,
        volume_wbtc, volume_usd, volume_strk,
        pool_address, protocol
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (transaction_hash) DO NOTHING
      RETURNING id`,
      [
        body.transactionHash, v.blockNumber, new Date(), body.userAddress,
        body.tokenIn, body.tokenOut, v.amountIn, v.amountOut,
        v.wbtc, v.usd, v.strk,
        text(body.poolAddress, 66), "avnu",
      ]
    );
    return result.rows[0]?.id;
  });
}
