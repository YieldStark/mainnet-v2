import type { Route } from "./+types/api.v1.positions";
import { errorResponse, json, throttled } from "~/lib/agent/http";
import { getPositions } from "~/lib/agent/service";

export async function loader({ request }: Route.LoaderArgs) {
  const limited = throttled(request);
  if (limited) return limited;
  try {
    const address = new URL(request.url).searchParams.get("address") ?? "";
    return json(await getPositions(address));
  } catch (error) {
    return errorResponse(error);
  }
}
