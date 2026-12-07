// Exact decimal <-> integer conversion (no floating point on token amounts).

export function toRaw(amount: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error("amount must be a positive decimal number");
  const [, whole, fraction = ""] = match;
  if (fraction.length > decimals) throw new Error(`amount has more than ${decimals} decimal places`);
  const raw = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (raw <= 0n) throw new Error("amount must be greater than zero");
  return raw;
}

export function fromRaw(raw: bigint, decimals: number): string {
  const s = raw.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const fraction = s.slice(s.length - decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
