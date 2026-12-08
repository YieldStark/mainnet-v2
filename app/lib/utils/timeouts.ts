/** starknet.js says "timed-out"; wallets say "timeout". */
export function isTimeout(error: unknown): boolean {
  return /timed?[ -]?out/i.test((error as { message?: string })?.message ?? "");
}
