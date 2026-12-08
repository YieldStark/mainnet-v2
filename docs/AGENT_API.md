# Agent API

Lets AI agents and other programs read lending markets on Starknet mainnet and
prepare transactions. **It never holds keys, signs or submits anything.** A plan
is a list of unsigned calls that the user reviews and signs in their own wallet.

Scope today: Vesu supply markets, deposit and withdraw. Not included yet: swaps,
borrowing, Troves vaults, and autonomous execution.

## HTTP

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/markets` | Markets with base APY, utilization, supplied USD, risk flags |
| GET | `/api/v1/recommend?asset=USDC&amount=100` | Eligible markets by base APY, plus rejection reasons |
| GET | `/api/v1/positions?address=0x…` | Current supply positions |
| POST | `/api/v1/plan` | Unsigned deposit or withdraw plan |

```bash
curl -X POST https://app.yieldstark.xyz/api/v1/plan \
  -H 'content-type: application/json' \
  -d '{"action":"deposit","marketId":"vesu-usdc-core","userAddress":"0x…","amount":"25"}'
```

`amount` is a decimal string in the asset's own units. When `approved` is false,
`calls` is empty and `checks` says why. Plans expire after five minutes.

`null` in market data means unknown. APY figures exclude token incentives.

## MCP

Stateless Streamable HTTP at `/api/mcp`. Tools: `list_markets`,
`recommend_market`, `get_positions`, `plan_transaction`. One message per request
(no JSON-RPC batches), 16 KB at most.

```bash
claude mcp add --transport http yieldstark https://app.yieldstark.xyz/api/mcp
```

## Guardrails

Enforced in code (`app/lib/agent/policy.ts`), not by any model. A request may
tighten these limits but not loosen them.

| Rule (deposits) | Server limit |
|---|---|
| Amount per plan | $10,000 |
| Utilization | at most 95% |
| Supplied liquidity | at least $100,000 |
| Base APY | at most 30% (higher is treated as abnormal) |

Also: unknown data blocks a deposit; approvals are for the exact amount; the
receiver and owner are always the user's address. Withdrawals are limited only
by the asset allowlist and the on-chain withdrawable amount, so a limit can never
trap funds.

The amount limit is per plan, not per day: nothing tracks totals across plans.

## Configuration

`STARKNET_RPC_URL` (optional, server side). Defaults to a public RPC node; set a
dedicated one for production traffic.

There is no rate limiting in the app. Add it at the edge (for example Vercel
Firewall) before advertising the API.

## Expiry and outages

- A plan is valid for `ttlSeconds` from when you requested it. Measure that with your own clock; `expiresAt` is the server's.
- If the Vesu API is unreachable, markets are returned with `null` figures and a `data-unavailable` flag. Deposit plans are rejected; withdrawals and position reads still work.

## Rate limits

Per client and per server instance: 120 requests a minute across the agent endpoints. Excess requests get a 429 with `Retry-After`.
