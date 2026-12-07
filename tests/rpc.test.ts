import { afterEach, expect, test, vi } from "vitest";
import { action } from "~/routes/api.rpc";
import { DEFAULT_RPC_URL, RPC_PROVIDERS } from "~/lib/utils/rpcEndpoints";
import { migrateNetworkState, SUPPORTED_NETWORKS } from "~/stores/network-store";

afterEach(() => vi.unstubAllGlobals());

function stubFetch() {
  const fetchMock = vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: ["0x1"] }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function post(body: unknown) {
  const request = new Request("http://app/api/rpc", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const result = (await action({ request } as never)) as { data: any; init: ResponseInit | null };
  return { status: result.init?.status ?? 200, body: result.data };
}

const call = { jsonrpc: "2.0", id: 1, method: "starknet_call", params: {} };

test("forwards a read call to a listed node, without following redirects", async () => {
  const fetchMock = stubFetch();
  const res = await post({ rpcUrl: DEFAULT_RPC_URL, payload: { ...call, extra: "x" } });
  expect(res.status).toBe(200);
  expect(res.body.result).toEqual(["0x1"]);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(DEFAULT_RPC_URL);
  expect(init.redirect).toBe("error");
  expect(JSON.parse(String(init.body))).toEqual(call);
});

test("refuses any other URL", async () => {
  const fetchMock = stubFetch();
  for (const rpcUrl of [
    "http://169.254.169.254/latest/meta-data",
    "http://localhost:5432",
    DEFAULT_RPC_URL + "/other",
    DEFAULT_RPC_URL + ".evil.example",
    [DEFAULT_RPC_URL],
    undefined,
  ]) {
    expect((await post({ rpcUrl, payload: call })).status).toBe(400);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

test("refuses write methods, batches and junk bodies", async () => {
  const fetchMock = stubFetch();
  const rpcUrl = DEFAULT_RPC_URL;
  for (const payload of [{ ...call, method: "starknet_addInvokeTransaction" }, [call], null]) {
    expect((await post({ rpcUrl, payload })).status).toBe(400);
  }
  expect((await post("not json")).status).toBe(400);
  expect((await post("null")).status).toBe(400);
  expect((await post("x".repeat(20_000))).status).toBe(413);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("saved settings for retired nodes move to the default", () => {
  for (const id of ["mainnet-lava", "mainnet-drpc", "mainnet-nethermind", "mainnet", undefined]) {
    const state = migrateNetworkState({ currentNetwork: { id, rpcUrl: "https://rpc.starknet.lava.build" } });
    expect(state.currentNetwork.rpcUrl).toBe(DEFAULT_RPC_URL);
  }
  expect(migrateNetworkState(undefined).currentNetwork).toBe(SUPPORTED_NETWORKS[0]);
  const zan = migrateNetworkState({ currentNetwork: { id: "mainnet-zan", rpcUrl: "stale" } });
  expect(zan.currentNetwork.rpcUrl).toBe(RPC_PROVIDERS.ZAN);
});
