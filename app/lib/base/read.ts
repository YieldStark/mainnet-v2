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
  const [walletAsset, allowance, shares, maxDeposit, maxWithdraw, maxRedeem] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...asset, functionName: "balanceOf", args: [account] },
      { ...asset, functionName: "allowance", args: [account, vault.address] },
      { ...shares4626, functionName: "balanceOf", args: [account] },
      { ...shares4626, functionName: "maxDeposit", args: [account] },
      { ...shares4626, functionName: "maxWithdraw", args: [account] },
      { ...shares4626, functionName: "maxRedeem", args: [account] },
    ],
  });
  const [walletEth, assets] = await Promise.all([
    client.getBalance({ address: account }),
    client.readContract({ ...shares4626, functionName: "convertToAssets", args: [shares] }),
  ]);
  return { walletAsset, walletEth, allowance, shares, assets, maxDeposit, maxWithdraw, maxRedeem };
}
