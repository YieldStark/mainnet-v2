import { useEffect, useRef, useState } from "react";
import { Bot, Check, Loader2, X } from "lucide-react";
import toast from "react-hot-toast";
import { useWalletStore } from "~/providers/wallet-store-provider";
import { useNetworkStore } from "~/stores/network-store";
import { recordDeposit, recordWithdrawal } from "~/lib/utils/recordTransaction";
import { saveLocalTransaction } from "~/lib/utils/transactionHistory";
import { executionSucceeded, signBlocker } from "~/lib/agent/signing";
import type { Market, Plan, PlanAction, Position } from "~/lib/agent/types";

// Assisted mode: the agent proposes, the policy engine checks, the user signs.

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    url,
    body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed");
  return result as T;
}

const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const card = "bg-[#101D22] rounded-4xl p-6";
const input =
  "w-full bg-[#0F1A1F] text-white px-4 py-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#97FCE4]";
const button =
  "px-5 py-3 bg-[#97FCE4] text-black font-medium rounded-xl hover:bg-[#85E6D1] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2";

export default function AgentPage() {
  const wallet = useWalletStore((state) => state.wallet);
  const connectedAddress = useWalletStore((state) => state.vaultAddress);
  const isConnected = useWalletStore((state) => state.isConnected);
  const privacyMode = useWalletStore((state) => state.privacyMode);
  const explorerUrl = useNetworkStore((state) => state.currentNetwork.explorerUrl);

  // The wallet object updates its own address on an account switch, without
  // re-rendering anything, so read it periodically.
  const liveAddress = () => ((wallet as any)?.address as string | undefined) ?? connectedAddress;
  const [address, setAddress] = useState(liveAddress);
  useEffect(() => {
    setAddress(liveAddress());
    const timer = setInterval(() => setAddress(liveAddress()), 1000);
    return () => clearInterval(timer);
  }, [wallet, connectedAddress]);

  const [markets, setMarkets] = useState<Market[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [action, setAction] = useState<PlanAction>("deposit");
  const [marketId, setMarketId] = useState("");
  const [amount, setAmount] = useState("");
  const [maxUsd, setMaxUsd] = useState("500");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [marketsError, setMarketsError] = useState("");
  const [positionsError, setPositionsError] = useState("");
  const requestedAt = useRef(0);
  const [refresh, setRefresh] = useState(0);
  // Bumped whenever the inputs or account change, to discard late responses.
  const latest = useRef(0);

  useEffect(() => {
    api<{ markets: Market[] }>("/api/v1/markets")
      .then((r) => {
        setMarkets(r.markets);
        setMarketsError("");
      })
      .catch((e) => setMarketsError(e.message));
  }, [refresh]);

  useEffect(() => {
    latest.current++;
    setPositions([]);
    setUnavailable([]);
    setPositionsError("");
    setPlan(null);
    if (!address) return;
    let stale = false;
    api<{ positions: Position[]; unavailableMarkets: string[] }>(`/api/v1/positions?address=${address}`)
      .then((r) => {
        if (stale) return;
        setPositions(r.positions);
        setUnavailable(r.unavailableMarkets);
      })
      .catch((e) => !stale && setPositionsError(e.message));
    return () => {
      stale = true;
    };
  }, [address, refresh]);

  // Any edit invalidates the reviewed plan, so what is signed is what is shown.
  const edit = <T,>(set: (v: T) => void) => (value: T) => {
    latest.current++;
    set(value);
    setPlan(null);
    setError("");
  };

  const review = async () => {
    const request = ++latest.current;
    const sentAt = Date.now();
    setBusy(true);
    setError("");
    setPlan(null);
    try {
      const result = await api<Plan>("/api/v1/plan", {
        action,
        marketId: selected,
        amount,
        // The account that will sign, which may differ from the one at connect.
        userAddress: liveAddress(),
        policy: maxUsd ? { maxAmountUsd: Number(maxUsd) } : undefined,
      });
      if (request === latest.current) {
        requestedAt.current = sentAt;
        setPlan(result);
      }
    } catch (e) {
      if (request === latest.current) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sign = async () => {
    if (!plan?.approved) return;
    const account = wallet as any;
    if (!account?.execute) return toast.error("Reconnect your wallet to sign");
    // The wallet's own form of the address, as the other pages record it.
    const signer: string = account.address;
    const blocker = signBlocker(plan, signer, privacyMode, requestedAt.current);
    if (blocker) {
      setPlan(null);
      return toast.error(blocker);
    }
    setBusy(true);
    let hash = "";
    // Shown on the History page, which reads what this browser saved.
    const remember = (status: "success" | "pending") =>
      saveLocalTransaction({
        hash,
        timestamp: Math.floor(Date.now() / 1000),
        type: plan.action,
        amount: plan.amount,
        from: plan.action === "deposit" ? signer : plan.market.vaultAddress,
        to: plan.action === "deposit" ? plan.market.vaultAddress : signer,
        status,
        blockNumber: 0,
        contractLabel: plan.market.name,
      });
    try {
      hash = (await account.execute(plan.calls)).transaction_hash;
      // Submitted: drop the plan so it cannot be signed twice.
      const signed = plan;
      setPlan(null);
      setAmount("");
      toast.loading("Waiting for confirmation…", { id: "agent-tx" });
      const receipt = await account.waitForTransaction(hash, {
        retryInterval: 5000,
        retries: 36, // about three minutes
        successStates: ["ACCEPTED_ON_L2", "ACCEPTED_ON_L1"],
      });
      if (!executionSucceeded(receipt)) {
        toast.error(explorerLink(hash, "Transaction reverted"), { id: "agent-tx", duration: 15000 });
        setRefresh((n) => n + 1);
        return;
      }
      remember("success");
      const record = signed.action === "deposit" ? recordDeposit : recordWithdrawal;
      await record({
        transactionHash: hash,
        userAddress: signer,
        amountUsd: signed.amountUsd ?? undefined,
        tokenAddress: signed.market.asset.address,
        tokenSymbol: signed.market.asset.symbol,
        amountRaw: signed.amountRaw,
        decimals: signed.market.asset.decimals,
        poolAddress: signed.market.poolAddress,
      });
      toast.success(explorerLink(hash, "Confirmed"), { id: "agent-tx", duration: 8000 });
      setRefresh((n) => n + 1);
    } catch (e) {
      // After submission a failed wait does not mean the transaction failed.
      if (hash) {
        remember("pending");
        toast(explorerLink(hash, "Submitted, not confirmed yet"), { id: "agent-tx", duration: 15000 });
      } else toast.error((e as Error).message || "Transaction was not sent", { id: "agent-tx" });
    } finally {
      setBusy(false);
    }
  };

  const explorerLink = (hash: string, label: string) => (
    <a href={`${explorerUrl}/tx/${hash}`} target="_blank" rel="noopener noreferrer" className="underline">
      {label}. Check the explorer
    </a>
  );

  // A failed position read must not stop a withdrawal; the plan checks on chain.
  const choices =
    action === "deposit" || positionsError
      ? markets
      : markets.filter((m) => positions.some((p) => p.marketId === m.id) || unavailable.includes(m.id));
  const selected = choices.some((m) => m.id === marketId) ? marketId : "";

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex items-center gap-4">
          <Bot className="w-8 h-8 text-[#97FCE4]" />
          <div>
            <h1 className="text-3xl font-medium text-white">Yield Assistant</h1>
            <p className="text-gray-400">
              Proposes a transaction and checks it against safety limits. Nothing moves until you sign.
            </p>
          </div>
        </div>
      </div>

      <div className={`${card} overflow-x-auto`}>
        <h2 className="text-xl font-medium text-white mb-4">Live markets</h2>
        <table className="w-full text-sm text-left">
          <thead className="text-gray-400">
            <tr>
              <th className="py-2">Market</th>
              <th>Base APY</th>
              <th>Utilization</th>
              <th>Supplied (whole pool)</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody className="text-white">
            {markets.map((m) => (
              <tr key={m.id} className="border-t border-gray-800">
                <td className="py-2">{m.name}</td>
                <td>{pct(m.supplyApyPct)}</td>
                <td>{pct(m.utilizationPct)}</td>
                <td>{m.suppliedUsd === null ? "—" : `$${Math.round(m.suppliedUsd).toLocaleString()}`}</td>
                <td className="text-yellow-400">{m.riskFlags.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!isConnected ? (
        <div className={`${card} text-gray-400`}>Connect your wallet to plan a transaction.</div>
      ) : (
        <div className={`${card} space-y-4`}>
          <h2 className="text-xl font-medium text-white">Plan a transaction</h2>
          {positions.length > 0 && (
            <ul className="text-sm text-gray-300">
              {positions.map((p) => (
                <li key={p.marketId}>
                  Position in {p.marketId}: {p.amount} {p.asset}
                </li>
              ))}
            </ul>
          )}
          {privacyMode && (
            <p className="text-sm text-yellow-400">
              Private mode is on. The Assistant only makes public transactions, so turn it off to continue.
            </p>
          )}
          {unavailable.length > 0 && (
            <p className="text-sm text-yellow-400">Could not read positions for: {unavailable.join(", ")}</p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="text-sm text-gray-400">
              Action
              <select
                disabled={busy}
                className={input}
                value={action}
                onChange={(e) => {
                  edit(setAction)(e.target.value as PlanAction);
                  setMarketId("");
                }}
              >
                <option value="deposit">Deposit</option>
                <option value="withdraw">Withdraw</option>
              </select>
            </label>
            <label className="text-sm text-gray-400">
              Market
              <select disabled={busy}
                className={input} value={selected} onChange={(e) => edit(setMarketId)(e.target.value)}>
                <option value="">Select…</option>
                {choices.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-gray-400">
              Amount
              <input disabled={busy}
                className={input} inputMode="decimal" value={amount} onChange={(e) => edit(setAmount)(e.target.value)} />
            </label>
            <label className="text-sm text-gray-400">
              Your deposit limit (USD)
              <input disabled={busy}
                className={input} inputMode="decimal" value={maxUsd} onChange={(e) => edit(setMaxUsd)(e.target.value)} />
            </label>
          </div>
          <button className={button} onClick={review} disabled={busy || privacyMode || !selected || !amount}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Review plan
          </button>

          {plan && (
            <div className="bg-[#0F1A1F] rounded-xl p-4 space-y-3">
              <p className="text-white font-medium">
                {plan.action === "deposit" ? "Deposit" : "Withdraw"} {plan.amount} {plan.market.asset.symbol} ·{" "}
                {plan.market.name} · base APY {pct(plan.market.supplyApyPct)}
              </p>
              <p className="text-xs text-gray-400 break-all">
                {plan.action === "deposit" ? "Shares go to" : "Funds go to"} {plan.userAddress}
              </p>
              <ul className="text-sm space-y-1">
                {plan.checks.map((c) => (
                  <li key={c.rule} className="flex items-center gap-2 text-gray-300">
                    {c.passed ? <Check className="w-4 h-4 text-green-400" /> : <X className="w-4 h-4 text-red-400" />}
                    {c.rule}: {c.detail}
                  </li>
                ))}
              </ul>
              {plan.warnings.map((w) => (
                <p key={w} className="text-sm text-yellow-400">{w}</p>
              ))}
              {plan.approved ? (
                <button className={button} onClick={sign} disabled={busy || privacyMode}>
                  Sign in wallet
                </button>
              ) : (
                <p className="text-sm text-red-400">Rejected by the safety policy. Nothing to sign.</p>
              )}
            </div>
          )}
        </div>
      )}
      {[marketsError, positionsError, error].filter(Boolean).map((message, i) => (
        <p key={i} className="text-sm text-red-400">{message}</p>
      ))}
    </div>
  );
}
