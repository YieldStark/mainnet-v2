import { expect, test } from "vitest";
import { handleMcp } from "~/lib/agent/mcp";

async function send(body: unknown) {
  const response = await handleMcp(
    new Request("http://app/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
  return { status: response.status, text: await response.text() };
}

const call = (policy: unknown) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "recommend_market", arguments: { asset: "USDC", policy } },
});

test("a misspelled policy limit is rejected, not dropped", async () => {
  const { text } = await send(call({ maxAmountUSD: 50 }));
  expect(text).toMatch(/maxAmountUSD/);
  expect(JSON.parse(text).result?.isError ?? true).toBe(true);
});

test("batches and oversized bodies are refused", async () => {
  expect((await send([call({}), call({})])).status).toBe(400);
  expect((await send("x".repeat(20_000))).status).toBe(413);
});
