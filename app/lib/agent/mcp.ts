// MCP tools over the same service as the HTTP API. Stateless, so it runs on
// serverless hosting: a new server and transport per request.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { getMarkets } from "./markets";
import { AgentError, buildPlan, getPositions, recommend } from "./service";

// Strict, so a misspelled limit is rejected rather than silently dropped.
const policy = z
  .strictObject({
    maxAmountUsd: z.number().nonnegative(),
    maxUtilizationPct: z.number().nonnegative(),
    minSuppliedUsd: z.number().nonnegative(),
    maxSupplyApyPct: z.number().nonnegative(),
    allowedAssets: z.array(z.string()),
  })
  .partial()
  .optional()
  .describe("Optional limits. These can only tighten the server's limits.");

async function run(work: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await work()) }] };
  } catch (error) {
    if (!(error instanceof AgentError)) console.error("MCP tool error:", error);
    const text = error instanceof AgentError ? error.message : "Upstream data source unavailable";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}

function createServer() {
  const server = new McpServer({ name: "yieldstark", version: "0.1.0" });
  const readOnly = { readOnlyHint: true };

  server.registerTool(
    "list_markets",
    {
      description:
        "List Vesu lending markets on Starknet mainnet with live base APY, utilization, supplied USD and risk flags. null means unknown.",
      annotations: readOnly,
    },
    () => run(getMarkets)
  );
  server.registerTool(
    "recommend_market",
    {
      description: "Rank markets for an asset that pass the safety policy, and explain why others were rejected.",
      inputSchema: { asset: z.string(), amount: z.string().optional(), policy },
      annotations: readOnly,
    },
    ({ asset, amount, policy }) => run(() => recommend(asset, amount, policy))
  );
  server.registerTool(
    "get_positions",
    {
      description: "Get a Starknet address's current lending positions in the listed markets.",
      inputSchema: { userAddress: z.string() },
      annotations: readOnly,
    },
    ({ userAddress }) => run(() => getPositions(userAddress))
  );
  server.registerTool(
    "plan_transaction",
    {
      description:
        "Build an UNSIGNED deposit or withdraw plan with policy checks. Nothing is executed: the user must review and sign the calls in their own wallet.",
      inputSchema: {
        action: z.enum(["deposit", "withdraw"]),
        marketId: z.string(),
        userAddress: z.string(),
        amount: z.string().describe("Human units of the asset, e.g. \"25.5\""),
        policy,
      },
      annotations: readOnly,
    },
    (args) => run(() => buildPlan(args))
  );
  return server;
}

const MAX_BODY_BYTES = 16_384;

const reject = (message: string, status: number) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message } }, { status });

export async function handleMcp(request: Request): Promise<Response> {
  const text = await request.clone().text();
  if (text.length > MAX_BODY_BYTES) return reject("Request body is too large", 413);
  // One message per request: a batch could fan out into hundreds of RPC calls.
  if (text.trimStart().startsWith("[")) return reject("Batch requests are not supported", 400);

  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
