import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Check, ChevronDown } from "lucide-react";
import { CHAINS, type AppChain } from "~/lib/chains";

/** The dropdown that moves between the Starknet and Base sides of the app. */
export default function ChainSwitcher({ current }: { current: AppChain }) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const active = CHAINS[current];

  useEffect(() => {
    if (!isOpen) return;
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Network: ${active.name}`}
        className="flex items-center space-x-2 px-3 py-2 bg-[#101D22] text-white rounded-full border border-gray-700 hover:border-gray-500 transition-colors"
      >
        <img src={active.icon} alt="" width={20} height={20} className="rounded-full" />
        <span className="text-sm font-medium hidden sm:block">{active.name}</span>
        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-48 bg-[#101D22] border border-gray-700 rounded-xl shadow-lg z-50 py-1"
        >
          {Object.values(CHAINS).map((chain) => (
            <button
              key={chain.id}
              type="button"
              role="menuitemradio"
              aria-checked={chain.id === current}
              onClick={() => {
                setIsOpen(false);
                if (chain.id !== current) navigate(chain.home);
              }}
              className={`w-full flex items-center justify-between px-4 py-3 text-sm hover:bg-gray-800 transition-colors ${
                chain.id === current ? "text-[#97FCE4]" : "text-white"
              }`}
            >
              <span className="flex items-center space-x-3">
                <img src={chain.icon} alt="" width={16} height={16} className="rounded-full" />
                <span className="font-medium">{chain.name}</span>
                {chain.id === "base" && <span className="text-xs text-gray-400">Beta</span>}
              </span>
              {chain.id === current && <Check className="w-4 h-4" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
