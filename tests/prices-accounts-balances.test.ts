import { pinAccount } from "~/lib/utils/pinAccount";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VESU_LENDING_POOLS, convertSharesToAssets, getVTokenBalance } from "~/lib/services/vesu";
import { createWalletStore, defaultInitState } from "~/stores/wallet-store";
import { USDC_ADDRESS, WBTC_ADDRESS } from "~/lib/utils/Constants";

const coingecko = (prices: object | null) =>
  vi.stubGlobal("fetch", async () => (prices ? Response.json(prices) : new Response("limit", { status: 429 })));
const good = { "wrapped-bitcoin": { usd: 50_000 }, "usd-coin": { usd: 1 }, starknet: { usd: 0.5 } };
const freshPrices = async () => {
  vi.resetModules();
  return import("~/lib/utils/priceConversion");
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("with no price available, a value is unknown rather than invented", async () => {
  const p = await freshPrices();
  coingecko(null);
  expect(await p.convertToUsd(WBTC_ADDRESS, "100000000", 8)).toBeNull();
  expect(await p.convertToStrk(USDC_ADDRESS, "1000000", 6)).toBeNull();
  // The same unit needs no price.
  expect(await p.convertToWbtc(WBTC_ADDRESS, "100000000", 8)).toBe(1);
});

test("the last good price is reused briefly, then dropped", async () => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  const p = await freshPrices();
  coingecko(good);
  expect(await p.convertToUsd(WBTC_ADDRESS, "100000000", 8)).toBe(50_000);
  coingecko(null);
  vi.advanceTimersByTime(5 * 60_000);
  expect(await p.convertToUsd(WBTC_ADDRESS, "100000000", 8)).toBe(50_000);
  vi.advanceTimersByTime(20 * 60_000);
  expect(await p.convertToUsd(WBTC_ADDRESS, "100000000", 8)).toBeNull();
});

test("other BTC assets are priced as BTC; unknown tokens are not worth zero", async () => {
  const p = await freshPrices();
  coingecko(good);
  const tbtc = VESU_LENDING_POOLS.find((x) => x.asset === "tBTC")!;
  expect(await p.convertToUsd(tbtc.assetAddress, String(10n ** 17n), 18)).toBe(5_000);
  expect(await p.convertToUsd("0xdead", "1", 6)).toBeNull();
});

test("an account switch in the wallet is adopted", () => {
  const wallet = { address: "0x0aaa" };
  const store = createWalletStore({
    ...defaultInitState, wallet, isConnected: true, vaultAddress: "0x0aaa", totalBalance: 5,
  });
  wallet.address = "0xAAA"; // same account, written differently
  expect(store.getState().syncAccount()).toBe(false);
  wallet.address = "0xbbb";
  expect(store.getState().syncAccount()).toBe(true);
  expect(store.getState().vaultAddress).toBe("0xbbb");
  expect(store.getState().totalBalance).toBe(0);
  store.getState().disconnectWallet();
  expect(store.getState().syncAccount()).toBe(false);
});

test("a failed balance read throws instead of returning a figure", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
  const rpc = "https://starknet-rpc.publicnode.com";
  await expect(getVTokenBalance(rpc, "0x1", "0x2")).rejects.toThrow();
  await expect(convertSharesToAssets(rpc, "0x1", 5n)).rejects.toThrow();
});

test("a flow started on one account cannot sign with another", async () => {
  const wallet = {
    address: "0xaaa",
    sent: [] as string[],
    execute(call: string) {
      this.sent.push(call);
    },
  };
  const pinned = pinAccount(wallet);
  pinned.execute("approve");
  wallet.address = "0xbbb"; // user switches while the approval confirms
  expect(() => pinned.execute("deposit")).toThrow(/account changed/);
  expect(wallet.sent).toEqual(["approve"]);
  expect(pinned.address).toBe("0xaaa"); // records go to who started it
  wallet.address = "0x0AAA";
  pinned.execute("deposit");
  expect(wallet.sent).toEqual(["approve", "deposit"]);
});
