// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import TrovesPositions from "~/components/dashboard/TrovesPositions";
import VesuPositions from "~/components/dashboard/VesuPositions";

const reads = vi.hoisted(() => ({ vesu: vi.fn(), shares: vi.fn(), supply: vi.fn() }));
const strategy = vi.hoisted(() => ({ id: "s", name: "Test LP", tvlUsd: 1000 }));

vi.mock("~/providers/wallet-store-provider", () => ({
  useWalletStore: (pick: any) => pick({ vaultAddress: "0x123" }),
}));
vi.mock("~/stores/network-store", () => ({
  useNetworkStore: (pick: any) => pick({ currentNetwork: { rpcUrl: "http://rpc", explorerUrl: "" } }),
}));
vi.mock("~/hooks/useVesuPoolData", () => ({ useVesuPoolData: () => ({ poolsData: [], isLoading: false }) }));
vi.mock("~/lib/services/vesu", async (original) => ({
  ...(await original<typeof import("~/lib/services/vesu")>()),
  getVTokenBalance: reads.vesu,
}));
vi.mock("~/lib/services/troves", async (original) => ({
  ...(await original<typeof import("~/lib/services/troves")>()),
  fetchTrovesStrategies: async () => [strategy],
  getTrovesWbtcUsdcStrategies: (all: unknown) => all,
  getVaultAddress: () => "0x1",
  getTrovesVaultShareBalance: reads.shares,
  getTrovesVaultTotalSupply: reads.supply,
}));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const down = async () => {
  throw new Error("rpc down");
};

test("unreadable Vesu balances are not reported as no positions", async () => {
  reads.vesu.mockImplementation(down);
  render(<VesuPositions onManagePosition={() => {}} />);
  expect(await screen.findByText(/Could not read:/)).toBeTruthy();
  expect(screen.queryByText("No active positions")).toBeNull();
});

test("a Troves position stays redeemable when its value cannot be read", async () => {
  reads.shares.mockResolvedValue(100n);
  reads.supply.mockImplementation(down);
  render(<TrovesPositions onManagePosition={() => {}} onWithdrawPosition={() => {}} />);
  expect(await screen.findByRole("button", { name: /Redeem|Withdraw/ })).toBeTruthy();
  expect(screen.queryByText("$0.00")).toBeNull();
});
