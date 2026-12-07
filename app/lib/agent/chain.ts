// Read-only Starknet calls. The RPC URL comes from the server only, never
// from the caller.
import { hash, num, uint256 } from "starknet";
import { DEFAULT_RPC_URL } from "~/lib/utils/rpcEndpoints";

export type ReadContract = (
  contractAddress: string,
  entrypoint: string,
  calldata: string[]
) => Promise<string[]>;

export const readContract: ReadContract = async (contractAddress, entrypoint, calldata) => {
  const res = await fetch(process.env.STARKNET_RPC_URL || DEFAULT_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "starknet_call",
      params: {
        request: {
          contract_address: contractAddress,
          entry_point_selector: num.toHex(hash.getSelectorFromName(entrypoint)),
          calldata: calldata.map((c) => num.toHex(c)),
        },
        block_id: "latest",
      },
    }),
  });
  const body = (await res.json()) as { result?: string[]; error?: { message?: string } };
  if (!body.result) throw new Error(`RPC ${entrypoint} failed: ${body.error?.message ?? res.status}`);
  return body.result;
};

export async function readU256(
  read: ReadContract,
  contractAddress: string,
  entrypoint: string,
  calldata: string[]
): Promise<bigint> {
  const result = await read(contractAddress, entrypoint, calldata);
  if (result.length < 2) throw new Error(`Unexpected ${entrypoint} result`);
  return uint256.uint256ToBN({ low: result[0], high: result[1] });
}
