import type { Route } from "./+types/api.v1.markets";
import { errorResponse, json } from "~/lib/agent/http";
import { getMarkets } from "~/lib/agent/markets";

export async function loader(_: Route.LoaderArgs) {
  try {
    return json({ chain: "starknet-mainnet", markets: await getMarkets() });
  } catch (error) {
    return errorResponse(error);
  }
}
