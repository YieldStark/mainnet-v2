import { erc20Abi, erc4626Abi, type Address, type PublicClient } from "viem";
import type { BaseVault } from "./config";
import type { VaultState } from "./plan";

/** Everything the page needs about one wallet and one vault. */
export async function readVaultState(
  client: PublicClient,
  vault: BaseVault,
  account: Address
): Promise<VaultState> {
  const asset = { address: vault.asset.address, abi: erc20Abi } as const;
  const shares4626 = { address: vault.address, abi: erc4626Abi } as const;
  const shares = await client.readContract({ ...shares4626, functionName: "balanceOf", args: [account] });
  // One call, so every figure comes from the same block. What the position is
  // worth and what can be withdrawn are compared with each other, and interest
  // accrues between blocks.
  const [walletAsset, allowance, assets, maxDeposit, maxWithdraw] = await client.multicall({
    allowFailure: false,
    batchSize: 0,
    contracts: [
      { ...asset, functionName: "balanceOf", args: [account] },
      { ...asset, functionName: "allowance", args: [account, vault.address] },
      { ...shares4626, functionName: "convertToAssets", args: [shares] },
      { ...shares4626, functionName: "maxDeposit", args: [account] },
      { ...shares4626, functionName: "maxWithdraw", args: [account] },
    ],
  });
  const walletEth = await client.getBalance({ address: account });
  return { walletAsset, walletEth, allowance, shares, assets, maxDeposit, maxWithdraw };
}
