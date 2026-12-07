// @vitest-environment jsdom
// The signing flow with a fake wallet and a stubbed API.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AgentPage from "~/routes/dashboard.agent";

const A = "0xaaa";
const state = vi.hoisted(() => ({ wallet: null as any, vaultAddress: "0xaaa", isConnected: true, privacyMode: false }));
const records = vi.hoisted(() => ({ recordDeposit: vi.fn(), recordWithdrawal: vi.fn() }));
const toasts = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn() }));

vi.mock("~/providers/wallet-store-provider", () => ({ useWalletStore: (pick: any) => pick(state) }));
vi.mock("~/stores/network-store", () => ({
  useNetworkStore: (pick: any) => pick({ currentNetwork: { explorerUrl: "https://x" } }),
}));
vi.mock("~/lib/utils/recordTransaction", () => records);
const history = vi.hoisted(() => ({ saveLocalTransaction: vi.fn() }));
vi.mock("~/lib/utils/transactionHistory", () => history);
vi.mock("react-hot-toast", () => ({ default: toasts }));

const market = {
  id: "m1",
  name: "Test Market",
  poolAddress: "0x1",
  asset: { symbol: "USDC", address: "0x2", decimals: 6 },
  supplyApyPct: 1,
  utilizationPct: 50,
  suppliedUsd: 1_000_000,
  riskFlags: [],
};
const planFor = (body: any) => ({
  action: body.action,
  market,
  userAddress: body.userAddress,
  amount: body.amount,
  amountRaw: "1",
  approved: true,
  checks: [],
  warnings: [],
  calls: [{ contractAddress: "0x2", entrypoint: "approve", calldata: [] }],
  // A server clock far behind this device's must not expire a fresh plan.
  expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
  ttlSeconds: 300,
});

let holdPlan: Promise<void>;
let positionsStatus = 200;

beforeEach(() => {
  holdPlan = Promise.resolve();
  positionsStatus = 200;
  state.privacyMode = false;
  state.wallet = {
    address: A,
    execute: vi.fn(async () => ({ transaction_hash: "0xfeed" })),
    waitForTransaction: vi.fn(async () => ({ execution_status: "SUCCEEDED" })),
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("markets")) return Response.json({ markets: [market] });
    if (url.includes("positions")) {
      if (positionsStatus !== 200) return Response.json({ error: "positions down" }, { status: positionsStatus });
      const held = url.includes("0xbbb") ? [{ marketId: "m1", asset: "USDC", amount: "7" }] : [];
      return Response.json({ positions: held, unavailableMarkets: [] });
    }
    await holdPlan;
    return Response.json(planFor(JSON.parse(String(init!.body))));
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function fillForm() {
  render(<AgentPage />);
  await screen.findByRole("option", { name: "Test Market" });
  fireEvent.change(screen.getByLabelText("Market"), { target: { value: "m1" } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
}
const review = () => fireEvent.click(screen.getByRole("button", { name: /Review plan/ }));
const sign = async () => fireEvent.click(await screen.findByRole("button", { name: "Sign in wallet" }));

test("a successful transaction is signed once and recorded", async () => {
  await fillForm();
  review();
  await sign();
  await waitFor(() => expect(records.recordDeposit).toHaveBeenCalledTimes(1));
  expect(state.wallet.execute).toHaveBeenCalledTimes(1);
  expect(history.saveLocalTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ hash: "0xfeed", type: "deposit", from: A, amount: "5", status: "success" })
  );
  expect(screen.queryByRole("button", { name: "Sign in wallet" })).toBeNull();
});

test("switching wallet account after review blocks signing", async () => {
  await fillForm();
  review();
  await screen.findByRole("button", { name: "Sign in wallet" });
  state.wallet.address = "0xbbb";
  await sign();
  expect(state.wallet.execute).not.toHaveBeenCalled();
  expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/account changed/));
});

test("a reverted transaction is not reported as success or recorded", async () => {
  state.wallet.waitForTransaction = vi.fn(async () => ({ execution_status: "REVERTED" }));
  await fillForm();
  review();
  await sign();
  await waitFor(() => expect(toasts.error).toHaveBeenCalled());
  expect(toasts.success).not.toHaveBeenCalled();
  expect(records.recordDeposit).not.toHaveBeenCalled();
  expect(history.saveLocalTransaction).not.toHaveBeenCalled();
});

test("the form is frozen while a plan is loading", async () => {
  let release!: () => void;
  holdPlan = new Promise((r) => (release = r));
  await fillForm();
  review();
  expect((screen.getByLabelText("Amount") as HTMLInputElement).disabled).toBe(true);
  await act(async () => release());
  expect((screen.getByLabelText("Amount") as HTMLInputElement).disabled).toBe(false);
});

test("private mode cannot start a public transaction", async () => {
  state.privacyMode = true;
  await fillForm();
  expect((screen.getByRole("button", { name: /Review plan/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Private mode is on/)).toBeTruthy();
});

const withdrawMode = () => fireEvent.change(screen.getByLabelText("Action"), { target: { value: "withdraw" } });

test("positions follow a wallet account switch", async () => {
  await fillForm();
  state.wallet.address = "0xbbb";
  expect(await screen.findByText(/Position in m1: 7 USDC/, {}, { timeout: 3000 })).toBeTruthy();
});

test("a failed position read does not block choosing a withdrawal", async () => {
  positionsStatus = 502;
  await fillForm();
  await screen.findByText("positions down");
  withdrawMode();
  expect(screen.getByRole("option", { name: "Test Market" })).toBeTruthy();
});
