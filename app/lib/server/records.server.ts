// Turns a record request into database values using only what the chain shows.
// The caller names the transaction, the account and the tokens; amounts, time
// and prices are read here, from transfers with the venue's own contracts.
import { hash as starkHash } from "starknet";
import { VESU_CONTRACTS, VESU_LENDING_POOLS } from "~/lib/services/vesu";
import { INTEGRATOR_FEE_RECIPIENT } from "~/lib/utils/integrator";
import { convertToStrk, convertToUsd, convertToWbtc } from "~/lib/utils/priceConversion";
import strategies from "~/providers/strategies.json";
import {
  VerificationError,
  emittedBy,
  felt,
  mentions,
  paid,
  readTransaction,
  type ChainTx,
} from "./verifyTx.server";

export const AVNU_EXCHANGE = "0x04270219d365d6b017231b52e92b3fb5d7c8378b05e9abc97724537a80e93b0f";
/** Where an Ekubo vault's deposits actually go. */
export const EKUBO_POSITIONS = "0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067";

const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
const USDC_E = "0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8";

interface Token {
  address: string;
  symbol: string;
  decimals: number;
}

const TOKENS = new Map<bigint, Token>(
  [
    { address: STRK, symbol: "STRK", decimals: 18 },
    { address: USDC_E, symbol: "USDC.e", decimals: 6 },
    ...VESU_LENDING_POOLS.map((p) => ({ address: p.assetAddress, symbol: p.asset, decimals: p.decimals })),
  ].map((t) => [BigInt(t.address), t])
);

interface Venue {
  vault: bigint;
  /** Saved as the record's pool. */
  pool: string;
  counterparties: Set<bigint>;
  tokens: Set<bigint>;
}

interface Strategy {
  contract: { address: string }[];
  depositToken: { address: string }[];
}

const VENUES: Venue[] = [
  ...VESU_LENDING_POOLS.map((p) => ({
    vault: BigInt(p.vTokenAddress),
    pool: p.poolAddress,
    counterparties: new Set([BigInt(p.vTokenAddress)]),
    tokens: new Set([BigInt(p.assetAddress)]),
  })),
  ...(strategies as { strategies: Strategy[] }).strategies.map((s) => ({
    vault: BigInt(s.contract[0].address),
    pool: s.contract[0].address,
    counterparties: new Set([BigInt(s.contract[0].address), BigInt(EKUBO_POSITIONS)]),
    tokens: new Set(s.depositToken.map((t) => BigInt(t.address))),
  })),
];

const LOAN_POOLS = new Set(
  [VESU_CONTRACTS.PRIME, VESU_CONTRACTS.RE7_USDC_CORE, VESU_CONTRACTS.RE7_USDC_PRIME, VESU_CONTRACTS.RE7_XBTC].map(BigInt)
);

// Protocol contracts move other people's money; they are never "the user".
const PROTOCOL = new Set<bigint>([
  ...VENUES.map((v) => v.vault),
  ...Object.values(VESU_CONTRACTS).map((a) => BigInt(a as string)),
  BigInt(AVNU_EXCHANGE),
  BigInt(EKUBO_POSITIONS),
]);

const MODIFY_POSITION = BigInt(starkHash.getSelectorFromName("ModifyPosition"));

export type Reader = (hash: string) => Promise<ChainTx>;

export const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value ? value.slice(0, max) : null;

/** One spelling per value, so the same transaction cannot be saved twice. */
export const canonical = (value: unknown): string => "0x" + felt(value).toString(16);

const tokenAddress = (token: bigint) => TOKENS.get(token)?.address ?? "0x" + token.toString(16);

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new VerificationError(message);
}

function account(value: unknown): bigint {
  const user = felt(value);
  check(!PROTOCOL.has(user), "That address is not an account");
  return user;
}

async function values(token: bigint, raw: bigint) {
  const known = TOKENS.get(token);
  if (!known) return { usd: null, wbtc: null, strk: null };
  const amount = raw.toString();
  return {
    usd: await convertToUsd(known.address, amount, known.decimals),
    wbtc: await convertToWbtc(known.address, amount, known.decimals),
    strk: await convertToStrk(known.address, amount, known.decimals),
  };
}

/** Adding an unknown part to a known one gives an unknown total. */
const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/** The stored column holds ten characters. */
function pairSymbol(tokens: bigint[]): string {
  const name = tokens.map((t) => TOKENS.get(t)?.symbol ?? "?").join("/");
  return (name.length > 10 ? name.replace("USDC.e", "USDCe") : name).slice(0, 10);
}

/** A deposit into, or withdrawal from, one of the app's vaults. */
export async function verifyVaultFlow(body: any, direction: "out" | "in", read: Reader = readTransaction) {
  const user = account(body.userAddress);
  const named = [
    ...new Set([body.tokenAddress, body.secondTokenAddress].filter((t) => t !== undefined).map(felt)),
  ];
  check(named.length > 0, "tokenAddress is required");
  const transactionHash = canonical(body.transactionHash);
  const tx = await read(transactionHash);

  const sign = direction === "out" ? 1n : -1n;
  for (const venue of VENUES) {
    if (!emittedBy(tx, venue.vault) || !named.every((t) => venue.tokens.has(t))) continue;
    const parts = named
      .map((token) => ({ token, raw: sign * paid(tx, token, user, venue.counterparties) }))
      .filter((p) => p.raw > 0n);
    if (parts.length === 0) continue;

    let total = await values(parts[0].token, parts[0].raw);
    for (const part of parts.slice(1)) {
      const next = await values(part.token, part.raw);
      total = { usd: sum(total.usd, next.usd), wbtc: sum(total.wbtc, next.wbtc), strk: sum(total.strk, next.strk) };
    }
    return {
      transactionHash,
      userAddress: canonical(body.userAddress),
      blockNumber: tx.blockNumber,
      timestamp: tx.timestamp,
      tokenAddress: tokenAddress(parts[0].token),
      tokenSymbol: pairSymbol(named),
      amountRaw: parts[0].raw.toString(),
      poolAddress: venue.pool,
      ...total,
    };
  }
  throw new VerificationError("That account made no such transfer with a supported vault");
}

/** A swap made through this app: AVNU's exchange, carrying this app's fee. */
export async function verifySwap(body: any, read: Reader = readTransaction) {
  const user = account(body.userAddress);
  const tokenIn = felt(body.tokenIn);
  const tokenOut = felt(body.tokenOut);
  check(tokenIn !== tokenOut, "A swap needs two different tokens");
  const transactionHash = canonical(body.transactionHash);
  const tx = await read(transactionHash);
  check(mentions(tx, BigInt(INTEGRATOR_FEE_RECIPIENT)), "Not a swap made through this app");
  const exchange = new Set([BigInt(AVNU_EXCHANGE)]);
  const amountIn = paid(tx, tokenIn, user, exchange);
  const amountOut = -paid(tx, tokenOut, user, exchange);
  check(amountIn > 0n && amountOut > 0n, "That account did not make this swap");
  return {
    transactionHash,
    userAddress: canonical(body.userAddress),
    blockNumber: tx.blockNumber,
    timestamp: tx.timestamp,
    tokenIn: tokenAddress(tokenIn),
    tokenOut: tokenAddress(tokenOut),
    amountIn: amountIn.toString(),
    amountOut: amountOut.toString(),
    ...(await values(tokenIn, amountIn)),
  };
}

/** A signed amount as the pool emits it: low, high, is-negative. */
function signed(data: string[], at: number): bigint {
  const size = BigInt(data[at]) + (BigInt(data[at + 1]) << 128n);
  return BigInt(data[at + 2]) === 0n ? size : -size;
}

function units(raw: bigint, token: Token): string {
  const scale = 10n ** BigInt(token.decimals);
  const fraction = (raw % scale).toString().padStart(token.decimals, "0").replace(/0+$/, "");
  return `${raw / scale}${fraction ? `.${fraction}` : ""} ${token.symbol}`;
}

const ACTIONS: Record<string, (collateral: bigint, debt: bigint) => boolean> = {
  borrow: (_, debt) => debt > 0n,
  repay: (_, debt) => debt < 0n,
  withdraw_collateral: (collateral, debt) => collateral < 0n && debt === 0n,
};

/** Assets and amounts come from the pool's own account of what changed. */
export async function verifyLoan(body: any, read: Reader = readTransaction) {
  const fits = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : undefined;
  if (!fits) throw new VerificationError("Invalid loan action", 400);
  const user = account(body.userAddress);
  const pool = felt(body.poolAddress);
  check(LOAN_POOLS.has(pool), "Unsupported pool");
  const transactionHash = canonical(body.transactionHash);
  const tx = await read(transactionHash);

  const change = tx.events.find(
    (e) =>
      BigInt(e.from_address) === pool &&
      BigInt(e.keys[0] ?? 0) === MODIFY_POSITION &&
      BigInt(e.keys[3] ?? 0) === user &&
      fits(signed(e.data, 0), signed(e.data, 6))
  );
  check(change !== undefined, "That account did not do this in this pool");

  const abs = (v: bigint) => (v < 0n ? -v : v);
  const collateral = abs(signed(change.data, 0));
  const debt = abs(signed(change.data, 6));
  const collateralToken = TOKENS.get(BigInt(change.keys[1]));
  const debtToken = TOKENS.get(BigInt(change.keys[2]));
  const main = body.action === "withdraw_collateral"
    ? { token: collateralToken, raw: collateral }
    : { token: debtToken, raw: debt };

  return {
    transactionHash,
    userAddress: canonical(body.userAddress),
    blockNumber: tx.blockNumber,
    timestamp: tx.timestamp,
    poolAddress: "0x" + pool.toString(16),
    poolLabel: text(body.poolLabel, 100),
    collateralSymbol: collateralToken?.symbol ?? null,
    debtSymbol: debtToken?.symbol ?? null,
    collateralRaw: collateral.toString(),
    debtRaw: debt.toString(),
    amount: main.token ? units(main.raw, main.token) : null,
    usd: main.token ? (await values(BigInt(main.token.address), main.raw)).usd : null,
  };
}
