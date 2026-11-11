import { contractErrorName } from '@deeppull/fhe-client/node';

import { UsageError } from './options.ts';

/**
 * What the scripts print. They print addresses, transaction hashes, block numbers, and counts.
 * An error can carry the RPC endpoint, whose URL often holds an API key, so every message goes
 * through `describeError`, which prefers the short message of viem and blanks out every secret.
 */

const REDACTED = '[redacted]';

/** The parts of a viem error that are read. */
interface ShortMessage {
  readonly shortMessage?: unknown;
  readonly message?: unknown;
}

/**
 * One line about a failure, safe to print.
 *
 * @param error What was thrown.
 * @param secrets Values that must never appear: the RPC endpoint and the keys.
 */
export function describeError(error: unknown, secrets: readonly (string | undefined)[]): string {
  const errorName = contractErrorName(error);
  let text: string;
  if (errorName !== undefined) {
    text = `The contract refused the call with ${errorName}.`;
  } else if (typeof error === 'object' && error !== null) {
    const { shortMessage, message } = error as ShortMessage;
    text =
      typeof shortMessage === 'string'
        ? shortMessage
        : typeof message === 'string'
          ? message
          : 'Unknown error.';
  } else {
    text = 'Unknown error.';
  }
  for (const secret of secrets) {
    if (secret !== undefined && secret.length >= 8) text = text.replaceAll(secret, REDACTED);
  }
  return text;
}

/**
 * Runs the main function of a script. A usage error prints the usage and exits with code 2;
 * any other failure prints one safe line and exits with code 1.
 */
export async function runScript(
  main: () => Promise<number>,
  usage: string,
  secrets: () => readonly (string | undefined)[],
): Promise<void> {
  try {
    process.exitCode = await main();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${usage}`);
      process.exitCode = 2;
      return;
    }
    console.error(`Failed: ${describeError(error, secrets())}`);
    process.exitCode = 1;
  }
}

/** A count with thousands separators. */
export function count(value: bigint | number): string {
  return value.toLocaleString('en-US');
}
