/**
 * The wait before a cast goes to the chain (ADR 0020, finding 6 of the UI play test). The
 * contract refuses a cast until the player's interval has passed since the block time of the
 * last cast (`CastTooSoon`), and the gas estimate that runs before every send checks it on the
 * latest block. On Sepolia that block can trail the clock by a whole slot, so a throw let go the
 * moment the HUD's countdown ends could be refused for a block that is only a few seconds old.
 * The throw check holds the throw until the interval has passed (`castBlocker`); this holds the
 * send until a block past it exists, while the magnet flies and sinks. Pure over its inputs; the
 * times are public.
 */

/** What the wait reads and how it sleeps. */
export interface BlockWaitIo {
  /** The time the next gas estimate runs at, chain seconds: the latest block's, or a local node's pending one. */
  readonly blockTime: () => Promise<number>;
  readonly sleep: (ms: number) => Promise<void>;
  /** A clock in milliseconds. */
  readonly now: () => number;
}

/** How often the latest block is read while the cast waits, in milliseconds. */
export const BLOCK_POLL_MS = 1_500;
/**
 * The longest a cast waits for its block, in milliseconds: two Sepolia slots and some. After it
 * the cast goes anyway, and a refusal says why (`describeFailure`).
 */
export const BLOCK_WAIT_MS = 30_000;

/**
 * Resolves once a block at or after `readyAt` exists, true, or false when it gave up after
 * `limitMs`. A failed read counts as "not yet". Resolves at once without a wait (`readyAt`
 * undefined: the first cast).
 */
export async function waitForBlockTime(
  io: BlockWaitIo,
  readyAt: number | undefined,
  pollMs: number = BLOCK_POLL_MS,
  limitMs: number = BLOCK_WAIT_MS,
): Promise<boolean> {
  if (readyAt === undefined) return true;
  const start = io.now();
  for (;;) {
    const time = await io.blockTime().catch(() => undefined);
    if (time !== undefined && time >= readyAt) return true;
    if (io.now() - start >= limitMs) return false;
    await io.sleep(pollMs);
  }
}
