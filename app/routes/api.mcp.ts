import type { Route } from "./+types/api.mcp";
import { CORS, json, preflight } from "~/lib/agent/http";
import { handleMcp } from "~/lib/agent/mcp";

async function handle(request: Request) {
  if (request.method === "OPTIONS") return preflight();
  // Stateless server: there is no event stream to GET and no session to DELETE.
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  const response = await handleMcp(request);
  for (const [key, value] of Object.entries(CORS)) response.headers.set(key, value);
  return response;
}

export const loader = ({ request }: Route.LoaderArgs) => handle(request);
export const action = ({ request }: Route.ActionArgs) => handle(request);
