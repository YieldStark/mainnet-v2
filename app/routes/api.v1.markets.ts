import type { Route } from "./+types/api.v1.markets";
import { errorResponse, json, throttled } from "~/lib/agent/http";
import { getMarkets } from "~/lib/agent/markets";

export async function loader({ request }: Route.LoaderArgs) {
  const limited = throttled(request);
  if (limited) return limited;
  try {
    return json({ chain: "starknet-mainnet", markets: await getMarkets() });
  } catch (error) {
    return errorResponse(error);
  }
}
