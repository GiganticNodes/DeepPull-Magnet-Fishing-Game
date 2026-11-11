/**
 * Helpers for sending game transactions with viem, shared by the client and the Node scripts.
 * Contract errors carry public facts only, so their names may be shown and logged.
 */

/** Gas one transaction may use on Ethereum networks since the Osaka hardfork (EIP-7825). */
export const TRANSACTION_GAS_CAP = 16_777_216n;

/**
 * The gas limit to send with a transaction. FHE work costs the same whatever the encrypted
 * values are, but the estimate runs against the state of an earlier block, so it gets a
 * quarter of headroom, up to the cap.
 */
export function gasLimitFor(estimate: bigint): bigint {
  const padded = (estimate * 125n) / 100n;
  return padded > TRANSACTION_GAS_CAP ? TRANSACTION_GAS_CAP : padded;
}

/** The parts of an error that are read. Every field is optional: errors come in all shapes. */
export interface ErrorLike {
  readonly name?: unknown;
  readonly code?: unknown;
  readonly cause?: unknown;
  readonly data?: { readonly errorName?: unknown } | null;
}

const MAX_CAUSE_DEPTH = 10;

/** The error and its causes, outermost first. */
export function causeChain(error: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current = error;
  while (typeof current === 'object' && current !== null && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = (current as ErrorLike).cause;
  }
  return chain;
}

/**
 * The name of the custom contract error a call reverted with, as viem decodes it with the game
 * ABI (`ContractFunctionRevertedError`), or undefined for any other failure.
 */
export function contractErrorName(error: unknown): string | undefined {
  for (const link of causeChain(error)) {
    const errorName = link.data?.errorName;
    if (link.name === 'ContractFunctionRevertedError' && typeof errorName === 'string') {
      return errorName;
    }
  }
  return undefined;
}
