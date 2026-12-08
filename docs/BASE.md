# Base (beta)

The header dropdown switches between Starknet (`/dashboard`) and Base (`/base`).

## What works

- Browser wallets (MetaMask, Coinbase Wallet extension, Rabby and others)
- Deposit and withdraw in three Morpho V1 vaults: two USDC, one WETH
- Exact token approvals, a simulation before each signature, per-wallet limits

APY is the vault share price growth over the last 7 days, read on-chain: after
fees, without token rewards.

The limits are enforced by this page only. A user can still call a vault directly.

## Configuration

Both are read at build time.

| Variable | Purpose |
| --- | --- |
| `VITE_BASE_BUILDER_CODE` | Builder Code from base.dev. Without it, no transaction is attributed. |
| `VITE_BASE_RPC_URL` | Optional RPC used ahead of the public ones. |

After setting the code, make one small transaction and check on Basescan that its
input data ends in `80218021802180218021802180218021`.

## Adding a vault

Edit `app/lib/base/config.ts`. Use a Morpho **V1** vault: V2 vaults report zero
from `maxWithdraw` and `maxDeposit`, which this code relies on.

## Not built yet

Coinbase Smart Wallet and WalletConnect, one-signature batching, Aave, swaps,
bridging, saving Base activity to the database, and agent access to Base.
