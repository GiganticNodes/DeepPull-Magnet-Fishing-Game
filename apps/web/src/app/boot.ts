/**
 * The boot guard of `index.html` as the client sees it. The guard is a plain script that runs
 * before any module: until the client has started, a failure that stops the start (the entry
 * script or a module it imports does not load, or one of them throws while it is evaluated)
 * reloads the page once, then shows the failed boot screen instead of an empty page. Errors of
 * browser extensions, failed images, and stray rejections never count (tested by
 * `boot-guard.test.ts`).
 */
export interface BootGuard {
  /** True once `main.tsx` runs: every module of the start loaded and evaluated. */
  started: boolean;
  /** True once the guard showed the failed boot screen. */
  failed: boolean;
  /** True once the guard scheduled its one automatic reload. */
  recovering?: boolean;
  /**
   * The "Reset local game data" action of the boot screen: clears the settings, the wallet
   * connection of older builds, the session storage, the site's service workers and caches, and
   * in the development server the browser's HTTP cache of the site. Resolves with the number of
   * `localStorage` keys removed.
   */
  resetLocalData?: () => Promise<number>;
  /**
   * A failure that stops the game: reloads once (at most once every five minutes per tab), or
   * shows the failed boot screen with `detail` (made safe by `sanitize`) on its Details line.
   */
  fail?: (detail: string) => void;
  /**
   * Reloads once after a failure that a fresh load can fix. False when the reload was already
   * used recently: the caller then shows its own error screen.
   */
  recover?: (detail: string) => boolean;
  /** A text without page addresses, fragments, or anything that looks like a key. */
  sanitize?: (text: string) => string;
  /** How the guard reloads the page (replaced by tests). */
  reloadPage?: () => void;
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
 * crash, so a later error never replaces the game with the boot screen. A failed screen that the
 * guard showed before is taken back (React replaces the boot screen as it renders).
 */
export function markClientStarted(page: object): void {
  const guard = bootGuardOf(page);
  if (guard === undefined) return;
  guard.started = true;
  if (!guard.failed) return;
  guard.failed = false;
  const documentOf = (page as { document?: Document }).document;
  documentOf?.querySelector('#root > .dp-boot')?.removeAttribute('data-state');
}

/** The message of a thrown value, or its kind. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { message } = error;
    if (typeof message === 'string') return message;
  }
  return String(error);
}

const MODULE_LOAD_FAILURE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Outdated Optimize Dep|Unable to preload CSS|does not provide an export named|import not found:|Importing binding name/i;

/**
 * True for an error of a module that did not load (a lazy part of the client, such as the 3D
 * world): an outdated cached file, a dependency the dev server optimized again, a dropped
 * request, or a file that was served in the middle of a save and lacks an export another
 * module imports (Chrome "does not provide an export named", Firefox "import not found",
 * Safari "Importing binding name ... is not found"; bug 149). A reload fixes these.
 */
export function isModuleLoadFailure(error: unknown): boolean {
  return MODULE_LOAD_FAILURE.test(messageOf(error));
}

/**
 * What the Details line may say about an error. A development build says the message. A
 * production build says only the kind of error: after the start a message may hold values the
 * player decrypted, and those never leave memory (CLAUDE.md section 9).
 */
export function failureDetail(error: unknown, development: boolean): string {
  if (development) {
    const name = error instanceof Error ? error.name : 'Error';
    return `${name}: ${messageOf(error)}`;
  }
  return error instanceof Error ? error.name : typeof error;
}

/**
 * A module of the client did not load after the start (`isModuleLoadFailure`): asks the guard
 * for its one automatic reload. True when the page is about to reload.
 */
export function recoverModuleLoad(page: object, error: unknown, development: boolean): boolean {
  return bootGuardOf(page)?.recover?.(failureDetail(error, development)) ?? false;
}

/**
 * A crash that no error boundary caught (React's `onUncaughtError`): React unmounted the game, so
 * the guard reloads once or shows the failed boot screen again, never an empty page.
 */
export function reportClientFailure(page: object, error: unknown, development: boolean): void {
  const guard = bootGuardOf(page);
  if (guard?.fail === undefined) return;
  guard.failed = false;
  guard.fail(failureDetail(error, development));
}
