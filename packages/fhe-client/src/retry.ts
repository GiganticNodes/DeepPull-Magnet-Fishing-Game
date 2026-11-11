/** How an action that may fail for a moment is tried again. */
export interface RetryPolicy {
  /** How often the action runs at most. */
  readonly attempts: number;
  /** Pause before the second run, in milliseconds. Every later pause is twice as long. */
  readonly delayMs: number;
  /** False for an error another run cannot fix. Default: every error is worth another run. */
  readonly retryable?: (error: unknown) => boolean;
  /** Waits for a number of milliseconds. Tests replace it. */
  readonly wait?: (milliseconds: number) => Promise<void>;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Runs an action until it succeeds, the attempts are used up, or it fails with an error that
 * is not worth another run. The last error is thrown as it is.
 */
export async function retrying<T>(run: () => Promise<T>, policy: RetryPolicy): Promise<T> {
  const wait = policy.wait ?? sleep;
  let delay = policy.delayMs;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= policy.attempts || policy.retryable?.(error) === false) throw error;
      await wait(delay);
      delay *= 2;
    }
  }
}

/** A missing signer or permit needs the player, not another run. */
export function isWorthRetrying(error: unknown): boolean {
  return !(error instanceof Error && /Sign|Wallet|Permit/.test(error.name));
}

/**
 * A handle written by a transaction that was just mined can be decrypted only once the
 * coprocessors have computed its ciphertext. Until then the relayer refuses, so the client
 * asks again: six runs over about 45 seconds.
 */
export const FRESH_HANDLE_RETRY: RetryPolicy = {
  attempts: 6,
  delayMs: 1_500,
  retryable: isWorthRetrying,
};
