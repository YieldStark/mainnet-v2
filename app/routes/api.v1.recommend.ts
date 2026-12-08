import type { Route } from "./+types/api.v1.recommend";
import { errorResponse, json, throttled } from "~/lib/agent/http";
import { AgentError, recommend } from "~/lib/agent/service";

export async function loader({ request }: Route.LoaderArgs) {
  const limited = throttled(request);
  if (limited) return limited;
  try {
    const params = new URL(request.url).searchParams;
    const asset = params.get("asset");
    if (!asset) throw new AgentError("asset is required");
    return json(await recommend(asset, params.get("amount") ?? undefined));
  } catch (error) {
    return errorResponse(error);
  }
}
