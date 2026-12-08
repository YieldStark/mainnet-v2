import { useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import type { Address, PublicClient } from "viem";
import { useAccount, usePublicClient } from "wagmi";
import { fromRaw } from "~/lib/agent/amount";
import { BASE_VAULTS, base, type BaseVault } from "~/lib/base/config";
import { PendingError, isRunning, runSteps, subscribe } from "~/lib/base/execute";
import { depositRoom, planDeposit, planUnwrap, planWithdraw, type Step, type VaultState } from "~/lib/base/plan";
import { readVaultState } from "~/lib/base/read";
import type { VaultYield } from "~/lib/base/yields";

export function meta() {
  return [{ title: "YieldStark on Base" }];
}

const EXPLORER = "https://basescan.org/tx/";
const TOAST = "base-tx";

/** Up to six decimals, never rounded up past what is really there. */
function short(raw: bigint, decimals: number): string {
  const [whole, fraction = ""] = fromRaw(raw, decimals).split(".");
  const cut = fraction.slice(0, 6).replace(/0+$/, "");
  if (raw > 0n && whole === "0" && !cut) return "<0.000001";
  return cut ? `${whole}.${cut}` : whole;
}

async function fetchYields(): Promise<Record<string, VaultYield>> {
  const res = await fetch("/api/base/vaults");
  if (!res.ok) throw new Error("Yield data unavailable");
  return (await res.json()).vaults;
}

const link = (hash: string, text: string) => (
  <a className="underline" href={EXPLORER + hash} target="_blank" rel="noreferrer">
    {text}
  </a>
);

/** Plans from a fresh read, then signs each step. Returns true when done. */
async function perform(account: Address, plan: () => Promise<Step[]>): Promise<boolean> {
  try {
    toast.loading("Checking...", { id: TOAST });
    const steps = await plan();
    const hash = await runSteps(account, steps, (step, index) =>
      toast.loading(`${step.label}: confirm in your wallet (${index + 1} of ${steps.length})`, { id: TOAST })
    );
    toast.success(<span>Done. {link(hash, "View on Basescan")}</span>, { id: TOAST, duration: 8000 });
    return true;
  } catch (error) {
    if (error instanceof PendingError) {
      toast(<span>Sent, still confirming. {link(error.hash, "Check Basescan")} before trying again.</span>, {
        id: TOAST,
        duration: 12000,
      });
      return false;
    }
    const message = (error as { shortMessage?: string }).shortMessage ?? (error as Error).message;
    toast.error(/rejected|denied/i.test(message) ? "Cancelled in your wallet." : message, {
      id: TOAST,
      duration: 8000,
    });
    return false;
  }
}

function VaultCard({ vault, info }: { vault: BaseVault; info?: VaultYield }) {
  // One action at a time, including one started before the page was left.
  const running = useSyncExternalStore(subscribe, isRunning, () => false);
  const [starting, setStarting] = useState(false);
  const busy = running || starting;
  const { address } = useAccount();
  const client = usePublicClient({ chainId: base.id }) as PublicClient;
  const [amount, setAmount] = useState("");
  const queries = useQueryClient();
  const { symbol, decimals } = vault.asset;

  const state = useQuery({
    queryKey: ["base-vault", vault.id, address],
    queryFn: () => readVaultState(client, vault, address!),
    enabled: Boolean(address),
    refetchInterval: 20_000,
  });
  const position: VaultState | undefined = state.data;

  const act = async (build: (fresh: VaultState) => Step[]) => {
    if (!address) return;
    setStarting(true);
    try {
      if (await perform(address, async () => build(await readVaultState(client, vault, address)))) {
        setAmount("");
      }
      // Every card: vaults of the same asset share the wallet balance.
      await queries.invalidateQueries({ queryKey: ["base-vault"] });
    } finally {
      setStarting(false);
    }
  };

  const apy = info?.apy == null ? "—" : `${(info.apy * 100).toFixed(2)}%`;
  const tvl =
    info?.tvl == null
      ? "—"
      : `${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(info.tvl)} ${symbol}`;
  const ready = Boolean(position) && !busy;
  const holds = Boolean(position && position.shares > 0n);
  const button = "flex-1 px-4 py-2 rounded-xl text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed";

  return (
    <section className="bg-[#101D22] rounded-2xl p-5 border border-gray-800 flex flex-col gap-4">
      <div className="flex justify-between items-start gap-3">
        <div>
          <h2 className="text-white font-semibold">{vault.name}</h2>
          <p className="text-xs text-gray-400">
            Morpho vault, curated by {vault.curator}.{" "}
            <a
              className="underline"
              href={`https://basescan.org/address/${vault.address}`}
              target="_blank"
              rel="noreferrer"
            >
              Contract
            </a>
          </p>
        </div>
        <div className="text-right">
          <div className="text-[#97FCE4] text-xl font-semibold">{apy}</div>
          <div className="text-xs text-gray-400">7-day APY · TVL {tvl}</div>
        </div>
      </div>

      {address && (
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-gray-400">Your deposit</dt>
          <dd className="text-right text-white">{position ? `${short(position.assets, decimals)} ${symbol}` : "—"}</dd>
          <dt className="text-gray-400">In wallet</dt>
          <dd className="text-right text-white">
            {position ? `${short(position.walletAsset, decimals)} ${symbol}` : "—"}
            {position && symbol === "WETH" && ` + ${short(position.walletEth, 18)} ETH`}
          </dd>
        </dl>
      )}
      {state.isError && <p className="text-xs text-red-400">Could not read your position. Retrying…</p>}

      <input
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.trim())}
        placeholder={`Amount in ${symbol}`}
        aria-label={`Amount in ${symbol} for ${vault.name}`}
        className="w-full bg-[#0F1A1F] border border-gray-700 rounded-xl px-3 py-2 text-white text-sm"
      />
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!ready || !amount}
          onClick={() => act((fresh) => planDeposit(vault, amount, address!, fresh))}
          className={`${button} bg-[#97FCE4] text-black`}
        >
          Deposit
        </button>
        <button
          type="button"
          disabled={!ready || !amount || !holds}
          onClick={() => act((fresh) => planWithdraw(vault, amount, address!, fresh))}
          className={`${button} border border-gray-600 text-white`}
        >
          Withdraw
        </button>
        <button
          type="button"
          disabled={!ready || !holds}
          onClick={() => act((fresh) => planWithdraw(vault, "max", address!, fresh))}
          className={`${button} border border-gray-600 text-white`}
        >
          Withdraw all
        </button>
      </div>
      <p className="text-xs text-gray-500">
        Beta limit {vault.cap} {symbol} per wallet
        {position ? `, room for ${short(depositRoom(vault, position), decimals)} ${symbol}` : ""}.
        {symbol === "WETH" && " ETH is wrapped as needed; withdrawals arrive as WETH."}
      </p>
      {symbol === "WETH" && position && position.walletAsset > 0n && (
        <button
          type="button"
          disabled={busy}
          onClick={() => act((fresh) => planUnwrap(fresh.walletAsset))}
          className="self-start text-xs text-[#97FCE4] underline disabled:opacity-50"
        >
          Unwrap {short(position.walletAsset, 18)} WETH to ETH
        </button>
      )}
    </section>
  );
}

export default function BaseEarnPage() {
  const { isConnected } = useAccount();
  const yields = useQuery({ queryKey: ["base-yields"], queryFn: fetchYields, refetchInterval: 60_000 });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">
          Earn on Base{" "}
          <span className="text-xs align-middle text-gray-400 border border-gray-700 rounded-full px-2 py-1">Beta</span>
        </h1>
        <p className="text-sm text-gray-400 mt-2">
          Deposit into Morpho lending vaults from your own wallet. Your vault shares stay at your address.
        </p>
      </div>
      <div className="rounded-xl border border-yellow-600/40 bg-yellow-600/10 text-yellow-200 text-sm p-4">
        Yields change and are not guaranteed. A vault lends your money out: a contract fault or a bad loan can lose some
        of it, and withdrawals can wait while the vault has little cash free. APY is what the vault paid over the last
        week, after its fee; token rewards are not included.
      </div>
      {!isConnected && (
        <p className="text-sm text-gray-300">Connect an Ethereum wallet to deposit or see your position.</p>
      )}
      {yields.isError && <p className="text-sm text-gray-400">Yield figures are unavailable right now.</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        {BASE_VAULTS.map((vault) => (
          <VaultCard key={vault.id} vault={vault} info={yields.data?.[vault.id]} />
        ))}
      </div>
    </div>
  );
}
