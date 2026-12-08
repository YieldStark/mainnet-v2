import type { Route } from "./+types/api.v1.plan";
import { errorResponse, json, preflight, readJson, throttled } from "~/lib/agent/http";
import { buildPlan, type PlanRequest } from "~/lib/agent/service";

export function loader({ request }: Route.LoaderArgs) {
  return request.method === "OPTIONS" ? preflight() : json({ error: "Use POST" }, 405);
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  const limited = throttled(request);
  if (limited) return limited;
  try {
    return json(await buildPlan((await readJson(request)) as unknown as PlanRequest));
  } catch (error) {
    return errorResponse(error);
  }
}
