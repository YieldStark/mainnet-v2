import { data } from "react-router";
import type { Route } from "./+types/api.rpc";
import { RPC_PROVIDERS } from "~/lib/utils/rpcEndpoints";
import { rateLimit } from "~/lib/server/rateLimit.server";

const ALLOWED_URLS: readonly string[] = Object.values(RPC_PROVIDERS);
const ALLOWED_METHODS: readonly string[] = ["starknet_call"];
const MAX_BODY_BYTES = 16_384;

/**
 * Server-side proxy for read-only Starknet RPC calls.
 *
 * The caller picks from a fixed list of nodes and methods. Anything else is
 * refused, so this cannot be used to make the server request arbitrary URLs.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return data({ error: "Method not allowed" }, { status: 405 });
  }

  // Generous: one page load makes dozens of reads.
  const limited = rateLimit(request, "rpc", 600);
  if (limited) return limited;

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return data({ error: "Request body is too large" }, { status: 413 });
  }

  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    return data({ error: "Invalid JSON" }, { status: 400 });
  }

  const { rpcUrl, payload } = body ?? {};
  if (!ALLOWED_URLS.includes(rpcUrl)) {
    return data({ error: "RPC endpoint not allowed" }, { status: 400 });
  }
  // A batch (array) has no method of its own, so it is refused here too.
  if (!ALLOWED_METHODS.includes(payload?.method)) {
    return data({ error: "RPC method not allowed" }, { status: 400 });
  }

  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Rebuilt from known fields so nothing else is forwarded.
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: payload.id ?? 1,
        method: payload.method,
        params: payload.params,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });

    return data(await response.json());
  } catch (error) {
    console.error("RPC proxy error:", error);
    return data({ error: "Failed to fetch from RPC endpoint" }, { status: 502 });
  }
}
