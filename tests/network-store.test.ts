import { afterEach, expect, test, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

async function loadStore(saved?: unknown) {
  const items = new Map<string, string>();
  if (saved) items.set("network-storage", JSON.stringify(saved));
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { localStorage: storage });
  vi.resetModules();
  const mod = await import("~/stores/network-store");
  const read = () => JSON.parse(items.get("network-storage")!);
  return { ...mod, read };
}

test("an old saved Lava setting is rewritten to the default", async () => {
  const { useNetworkStore, read } = await loadStore({
    state: { currentNetwork: { id: "mainnet-lava", rpcUrl: "https://rpc.starknet.lava.build" } },
    version: 3,
  });
  expect(useNetworkStore.persist.hasHydrated()).toBe(true);
  expect(useNetworkStore.getState().currentNetwork.id).toBe("mainnet-publicnode");
  expect(read()).toEqual({ state: { currentNetwork: { id: "mainnet-publicnode" } }, version: 4 });
});

test("a chosen network is saved and restored in full", async () => {
  const first = await loadStore();
  first.useNetworkStore.getState().setCurrentNetwork(first.SUPPORTED_NETWORKS[1]);
  const second = await loadStore(first.read());
  expect(second.useNetworkStore.getState().currentNetwork).toEqual(second.SUPPORTED_NETWORKS[1]);
});
