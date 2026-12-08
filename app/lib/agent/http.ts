// Response helpers for the public agent API.
import { rateLimit } from "~/lib/server/rateLimit.server";
import { AgentError } from "./service";

const MAX_BODY_BYTES = 16_384;

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version",
};

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });
}

/** A 429 response when this client is calling too often, else null. */
export function throttled(request: Request): Response | null {
  const limited = rateLimit(request, "agent", 120);
  if (limited) for (const [key, value] of Object.entries(CORS)) limited.headers.set(key, value);
  return limited;
}

export const preflight = () => new Response(null, { status: 204, headers: CORS });

export function errorResponse(error: unknown): Response {
  if (error instanceof AgentError) return json({ error: error.message }, 400);
  console.error("Agent API error:", error);
  return json({ error: "Upstream data source unavailable" }, 502);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new AgentError("Request body is too large");
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // fall through
  }
  throw new AgentError("Request body must be a JSON object");
}
