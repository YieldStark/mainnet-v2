import { useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";

const BUTTON =
  "px-4 lg:px-8 py-2 lg:py-3 bg-[#97FCE4] text-black font-medium rounded-full hover:bg-[#85E6D1] transition-colors text-sm lg:text-base disabled:opacity-50";

/** Connects an EVM wallet. Only rendered inside the Base provider. */
export default function BaseWalletButton() {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const [isOpen, setIsOpen] = useState(false);

  if (isConnected && address) {
    return (
      <div className="flex items-center space-x-3">
        <div className="hidden sm:block text-xs text-gray-400 font-mono">
          {address.slice(0, 6)}...{address.slice(-4)}
        </div>
        <button type="button" onClick={() => disconnect()} className={BUTTON}>
          Disconnect
        </button>
      </div>
    );
  }

  // Wallets that announce themselves are listed by name; the generic entry is
  // only needed when none did.
  const named = connectors.filter((c) => c.id !== "injected");
  const options = named.length > 0 ? named : connectors;

  return (
    <div className="relative">
      <button type="button" onClick={() => setIsOpen((open) => !open)} disabled={isPending} className={BUTTON}>
        {isPending ? "Connecting..." : "Connect wallet"}
      </button>
      {isOpen && (
        <div className="absolute right-0 mt-2 w-60 bg-[#101D22] border border-gray-700 rounded-xl shadow-lg z-50 py-1">
          {options.map((connector) => (
            <button
              key={connector.uid}
              type="button"
              onClick={() => connect({ connector }, { onSuccess: () => setIsOpen(false) })}
              className="w-full flex items-center space-x-3 px-4 py-3 text-sm text-white hover:bg-gray-800"
            >
              {connector.icon && <img src={connector.icon} alt="" width={20} height={20} />}
              <span>{connector.id === "injected" ? "Browser wallet" : connector.name}</span>
            </button>
          ))}
          {error && (
            <p className="px-4 py-2 text-xs text-red-400">
              Could not connect. Check that an Ethereum wallet is installed and unlocked.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
