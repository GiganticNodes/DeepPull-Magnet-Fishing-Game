import { redactForLog } from '@deeppull/fhe-client/node';
import type { Address } from 'viem';

/**
 * The output of the bot. Lines carry public facts only: addresses, transaction hashes, places,
 * cells, record ids, and what was bought. A private key, an RPC address, or a decrypted value
 * never reaches a line.
 */

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

/** `0x1234..abcd`: enough to tell the wallets of a run apart. */
export function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}..${address.slice(-4)}`;
}

/**
 * A short, printable reason for an error: its name and first line, with any URL removed by the
 * redaction the season scripts share. RPC addresses often carry an API key, and error messages
 * of RPC clients repeat them.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const short = (error as Error & { shortMessage?: unknown }).shortMessage;
  const message = typeof short === 'string' && short !== '' ? short : error.message;
  const firstLine = message.split('\n')[0] ?? '';
  return `${error.name}: ${redactForLog(firstLine)}`.trim();
}

function timestamp(): string {
  return new Date().toISOString().slice(11, 19);
}

/** A logger whose lines start with the time and the wallet. */
export function walletLogger(address: Address, write: (line: string) => void): Logger {
  const prefix = shortAddress(address);
  return {
    info: (message) => {
      write(`${timestamp()} ${prefix}  ${message}`);
    },
    warn: (message) => {
      write(`${timestamp()} ${prefix}  warning: ${message}`);
    },
  };
}
