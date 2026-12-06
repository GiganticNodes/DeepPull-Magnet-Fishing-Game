/**
 * The boot guard of `index.html` as the client sees it. The guard is a plain script that runs
 * before any module: until the client has started, a module that fails to load or throws shows
 * the failed boot screen instead of an empty page (tested by `boot-guard.test.ts`).
 */
export interface BootGuard {
  /** True once `main.tsx` runs: every module of the start loaded and evaluated. */
  started: boolean;
  /** True once the guard showed the failed boot screen. */
  failed: boolean;
  /**
   * The "Reset local game data" action of the boot screen: clears the settings, the wallet
   * connection of older builds, the session storage, and the site's service workers and caches.
   * Resolves with the number of `localStorage` keys removed.
   */
  resetLocalData?: () => Promise<number>;
}

/** The page global that holds the guard. */
export const BOOT_GUARD_GLOBAL = '__deepPullBoot';

/** The guard of a page, when `index.html` installed one. */
export function bootGuardOf(page: object): BootGuard | undefined {
  const value: unknown = (page as Record<string, unknown>)[BOOT_GUARD_GLOBAL];
  if (typeof value !== 'object' || value === null) return undefined;
  return 'started' in value && 'failed' in value ? (value as BootGuard) : undefined;
}

/**
 * Tells the guard that the client started. From here on the React error boundaries own every
 * crash, so a later error never replaces the game with the boot screen.
 */
export function markClientStarted(page: object): void {
  const guard = bootGuardOf(page);
  if (guard !== undefined) guard.started = true;
}
