// Turns a record request into database values using only what the chain shows.
// The caller names the transaction and what kind it was; amounts, block and
// prices are read here.
import { VESU_CONTRACTS, VESU_LENDING_POOLS } from "~/lib/services/vesu";
import { INTEGRATOR_FEE_RECIPIENT } from "~/lib/utils/integrator";
import { convertToStrk, convertToUsd, convertToWbtc } from "~/lib/utils/priceConversion";
import strategies from "~/providers/strategies.json";
import {
  VerificationError,
  emittedBy,
  felt,
  involves,
  mentions,
  moved,
  readTransaction,
  type ChainTx,
} from "./verifyTx.server";

const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const USDC_E = "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";

const TOKENS = new Map<bigint, { symbol: string; decimals: number }>([
  [BigInt(STRK), { symbol: "STRK", decimals: 18 }],
  [BigInt(USDC_E), { symbol: "USDC.e", decimals: 6 }],
  ...VESU_LENDING_POOLS.map(
    (p) => [BigInt(p.assetAddress), { symbol: p.asset, decimals: p.decimals }] as const
  ),
]);

const VAULTS = [
  ...VESU_LENDING_POOLS.map((p) => BigInt(p.vTokenAddress)),
  ...(strategies as { strategies: { contract: { address: string }[] }[] }).strategies.map((s) =>
    BigInt(s.contract[0].address)
  ),
];

const LOAN_POOLS = new Set(
  [VESU_CONTRACTS.PRIME, VESU_CONTRACTS.RE7_USDC_CORE, VESU_CONTRACTS.RE7_USDC_PRIME, VESU_CONTRACTS.RE7_XBTC].map(BigInt)
);

export type Reader = (hash: string) => Promise<ChainTx>;

const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value ? value.slice(0, max) : null;

const require_ = (ok: boolean, message: string) => {
  if (!ok) throw new VerificationError(message);
};

async function values(token: string, raw: bigint) {
  const decimals = TOKENS.get(BigInt(token))?.decimals;
  if (decimals === undefined) return { usd: null, wbtc: null, strk: null };
  const amount = raw.toString();
  return {
    usd: await convertToUsd(token, amount, decimals),
    wbtc: await convertToWbtc(token, amount, decimals),
    strk: await convertToStrk(token, amount, decimals),
  };
}

/** Adding an unknown part to a known one gives an unknown total. */
const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/** A deposit into, or withdrawal from, one of the app's vaults. */
export async function verifyVaultFlow(body: any, direction: "out" | "in", read: Reader = readTransaction) {
  const user = felt(body.userAddress);
  const named = [body.tokenAddress, body.secondTokenAddress].filter((t) => t !== undefined);
  require_(named.length > 0, "tokenAddress is required");
  named.forEach(felt);
  const tx = await read(body.transactionHash);
  require_(
    emittedBy(tx, new Set(VAULTS)) || VAULTS.some((v) => mentions(tx, v)),
    "Not a transaction with a supported vault"
  );

  const parts = (named as string[])
    .map((token) => ({ token, raw: moved(tx, BigInt(token), user, direction) }))
    .filter((p) => p.raw > 0n);
  require_(parts.length > 0, "That account moved none of this token");

  let total = await values(parts[0].token, parts[0].raw);
  for (const part of parts.slice(1)) {
    const next = await values(part.token, part.raw);
    total = { usd: sum(total.usd, next.usd), wbtc: sum(total.wbtc, next.wbtc), strk: sum(total.strk, next.strk) };
  }
  return {
    blockNumber: tx.blockNumber,
    tokenAddress: parts[0].token,
    tokenSymbol: named.map((t) => TOKENS.get(BigInt(t as string))?.symbol ?? "?").join("/"),
    amountRaw: parts[0].raw.toString(),
    ...total,
  };
}

/** A swap routed through this app, identified by its integrator fee. */
export async function verifySwap(body: any, read: Reader = readTransaction) {
  const user = felt(body.userAddress);
  const tokenIn = felt(body.tokenIn);
  const tokenOut = felt(body.tokenOut);
  const tx = await read(body.transactionHash);
  require_(mentions(tx, BigInt(INTEGRATOR_FEE_RECIPIENT)), "Not a swap made through this app");
  const amountIn = moved(tx, tokenIn, user, "out", BigInt(STRK));
  const amountOut = moved(tx, tokenOut, user, "in");
  require_(amountIn > 0n && amountOut > 0n, "That account did not make this swap");
  return {
    blockNumber: tx.blockNumber,
    amountIn: amountIn.toString(),
    amountOut: amountOut.toString(),
    ...(await values(body.tokenIn, amountIn)),
  };
}

export async function verifyLoan(body: any, read: Reader = readTransaction) {
  const user = felt(body.userAddress);
  const pool = felt(body.poolAddress);
  require_(LOAN_POOLS.has(pool), "Unsupported pool");
  const tx = await read(body.transactionHash);
  require_(emittedBy(tx, new Set([pool])) && involves(tx, user), "That account did not use this pool");
  return {
    blockNumber: tx.blockNumber,
    poolLabel: text(body.poolLabel, 100),
    collateralSymbol: text(body.collateralSymbol, 20),
    debtSymbol: text(body.debtSymbol, 20),
    amount: text(body.amount, 120),
  };
}

export { text };
