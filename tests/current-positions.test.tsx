// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import CurrentPositions from "~/components/dashboard/CurrentPositions";
import { VESU_LENDING_POOLS } from "~/lib/services/vesu";

const state = vi.hoisted(() => ({ priceUsd: null as number | null, pools: [] as unknown[] }));
const wbtc = VESU_LENDING_POOLS.find((p) => p.asset === "WBTC")!;

vi.mock("~/hooks/useVesuPoolData", () => ({
  useVesuPoolData: () => ({ poolsData: state.pools, isLoading: false }),
}));
const noStrategies = vi.hoisted(() => [] as never[]);
vi.mock("~/hooks/useTrovesStrategies", () => ({
  useTrovesStrategies: () => ({ strategies: noStrategies, isLoading: false }),
}));
vi.mock("~/providers/wallet-store-provider", () => ({
  useWalletStore: (select: (s: object) => unknown) => select({ vaultAddress: "0x123" }),
}));
vi.mock("~/stores/network-store", () => ({
  useNetworkStore: (select: (s: object) => unknown) => select({ currentNetwork: { rpcUrl: "http://rpc" } }),
}));
// Half a WBTC in one pool, nothing elsewhere.
vi.mock("~/lib/services/vesu", async (original) => ({
  ...(await original<typeof import("~/lib/services/vesu")>()),
  getVTokenBalance: async (_rpc: string, vToken: string) => (vToken === wbtc.vTokenAddress ? 1n : 0n),
  convertSharesToAssets: async () => BigInt(10 ** wbtc.decimals / 2),
}));

afterEach(cleanup);

const show = (priceUsd: number | null) => {
  state.pools = [{ vTokenAddress: wbtc.vTokenAddress, priceUsd, apyPct: 1.5, tvlUsd: 1000 }];
  render(<CurrentPositions />);
};

test("a BTC position is valued at the live price", async () => {
  show(46_000);
  expect(await screen.findByText("$23.00K")).toBeTruthy();
});

test("a held asset with no price shows a dash, not a figure", async () => {
  show(null);
  await screen.findByText("$0.00"); // the other card, which holds nothing
  expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  expect(screen.queryByText("$48.50K")).toBeNull();
});
