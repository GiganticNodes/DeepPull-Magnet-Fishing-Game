/** Options of `readUntil`. */
export interface ReadUntilOptions {
  /** Reads before giving up, the first one included. */
  readonly attempts?: number;
  /** Pause between two reads, in milliseconds. */
  readonly delayMs?: number;
  /** Waits for a number of milliseconds. Tests pass one that does not wait. */
  readonly sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_ATTEMPTS = 6;
const DEFAULT_DELAY_MS = 1_000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Reads a value until it shows what a mined transaction wrote. An RPC endpoint behind a load
 * balancer can answer from a node one block behind the receipt, so a read right after a
 * confirmation may still return the state from before it.
 *
 * @returns The first value that `done` accepts, or the last value read when none did: the
 *   caller decides what a value that never caught up means.
 */
export async function readUntil<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  options: ReadUntilOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const sleep = options.sleep ?? wait;
  let value = await read();
  for (let attempt = 1; attempt < attempts && !done(value); attempt += 1) {
    await sleep(options.delayMs ?? DEFAULT_DELAY_MS);
    value = await read();
  }
  return value;
}
