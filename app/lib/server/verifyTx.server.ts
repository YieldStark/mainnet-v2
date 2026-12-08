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
  /** When the block was made, not when the record was sent. */
  timestamp: Date;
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
      // A transaction not yet in a block has just happened.
      const block =
        receipt.block_number === undefined
          ? null
          : await rpc(node, "starknet_getBlockWithTxHashes", {
              block_id: { block_number: receipt.block_number },
            });
      return {
        blockNumber: receipt.block_number ?? 0,
        timestamp: block ? new Date(block.timestamp * 1000) : new Date(),
        events: receipt.events ?? [],
      };
    } catch (error) {
      if (error instanceof VerificationError) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new VerificationError("Transaction not found on-chain", 503);
}

/** Did this contract take part? */
export function emittedBy(tx: ChainTx, contract: bigint): boolean {
  return tx.events.some((e) => BigInt(e.from_address) === contract);
}

export function mentions(tx: ChainTx, address: bigint): boolean {
  return tx.events.some((e) => [...e.keys, ...e.data].some((v) => BigInt(v) === address));
}

/**
 * What the user paid of `token` to these counterparties, less what they sent
 * back (a refund). Negative means the user received it. Transfers with anyone
 * else, such as the network fee, are not part of the action.
 */
export function paid(tx: ChainTx, token: bigint, user: bigint, counterparties: Set<bigint>): bigint {
  let total = 0n;
  for (const e of tx.events) {
    if (BigInt(e.from_address) !== token || BigInt(e.keys[0] ?? 0) !== TRANSFER) continue;
    // Newer tokens index from/to in keys; older ones put everything in data.
    const fields = [...e.keys.slice(1), ...e.data].map((v) => BigInt(v));
    if (fields.length < 4) continue;
    const [from, to, low, high] = fields;
    const amount = low + (high << 128n);
    if (from === user && counterparties.has(to)) total += amount;
    if (to === user && counterparties.has(from)) total -= amount;
  }
  return total;
}
