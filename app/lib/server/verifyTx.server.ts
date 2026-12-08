// Reads a transaction from the chain so records are built from what happened,
// not from what the caller says happened.
import { hash as starkHash } from "starknet";
import { RPC_PROVIDERS } from "~/lib/utils/rpcEndpoints";

export class VerificationError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
  }
}

const TRANSFER = BigInt(starkHash.getSelectorFromName("Transfer"));
const ATTEMPTS = 6;
const DELAY_MS = 3_000;
/** Starknet's field prime: no address or hash can reach it. */
const FIELD = 2n ** 251n + 17n * 2n ** 192n + 1n;

interface RawEvent {
  from_address: string;
  keys: string[];
  data: string[];
}

export interface ChainTx {
  blockNumber: number;
  sender: bigint;
  feeRaw: bigint;
  events: RawEvent[];
}

export type Rpc = (url: string, method: string, params: unknown) => Promise<any>;

const rpcCall: Rpc = async (url, method, params) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
};

export function felt(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value) || BigInt(value) >= FIELD) {
    throw new VerificationError("Invalid address or hash", 400);
  }
  return BigInt(value);
}

/** The confirmed, successful transaction. Waits briefly for the node to see it. */
export async function readTransaction(
  txHash: string,
  rpc: Rpc = rpcCall,
  delayMs = DELAY_MS
): Promise<ChainTx> {
  felt(txHash);
  const nodes = Object.values(RPC_PROVIDERS);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const node = nodes[attempt % nodes.length];
    try {
      const params = { transaction_hash: txHash };
      const receipt = await rpc(node, "starknet_getTransactionReceipt", params);
      if (receipt.execution_status !== "SUCCEEDED") {
        throw new VerificationError("Transaction did not succeed");
      }
      const tx = await rpc(node, "starknet_getTransactionByHash", params);
      return {
        blockNumber: receipt.block_number ?? 0,
        sender: BigInt(tx.sender_address ?? 0),
        feeRaw: BigInt(receipt.actual_fee?.amount ?? 0),
        events: receipt.events ?? [],
      };
    } catch (error) {
      if (error instanceof VerificationError) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new VerificationError("Transaction not found on-chain", 503);
}

/** Did any of these contracts take part? */
export function emittedBy(tx: ChainTx, contracts: Set<bigint>): boolean {
  return tx.events.some((e) => contracts.has(BigInt(e.from_address)));
}

export function mentions(tx: ChainTx, address: bigint): boolean {
  return tx.events.some((e) => [...e.keys, ...e.data].some((v) => BigInt(v) === address));
}

export function involves(tx: ChainTx, user: bigint): boolean {
  return tx.sender === user || mentions(tx, user);
}

/** Total of `token` that left ("out") or reached ("in") the user. */
export function moved(
  tx: ChainTx,
  token: bigint,
  user: bigint,
  direction: "in" | "out",
  feeToken?: bigint
): bigint {
  const amounts: bigint[] = [];
  for (const e of tx.events) {
    if (BigInt(e.from_address) !== token || BigInt(e.keys[0] ?? 0) !== TRANSFER) continue;
    // Newer tokens index from/to in keys; older ones put everything in data.
    const fields = [...e.keys.slice(1), ...e.data].map((v) => BigInt(v));
    if (fields.length < 4) continue;
    const [from, to, low, high] = fields;
    if ((direction === "out" ? from : to) === user) amounts.push(low + (high << 128n));
  }
  // The network fee is itself a transfer from the user; it is not part of a trade.
  if (direction === "out" && feeToken === token) {
    const fee = amounts.lastIndexOf(tx.feeRaw);
    if (fee >= 0) amounts.splice(fee, 1);
  }
  return amounts.reduce((sum, a) => sum + a, 0n);
}
