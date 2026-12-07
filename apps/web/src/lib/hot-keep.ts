/**
 * Module state that survives a hot update of the development server (bug 138). A hot update runs
 * a changed module again, and every module that imports it up to the nearest React component.
 * Module level state made at the top of such a module (a store, a timer started by a component
 * that is not run again) would then exist twice: the components that run again read the new
 * copy while a timer of the old module still writes the old one. The fish prompt disappeared that
 * way when another file of the shore watch was edited while the game ran. `hotKept` hands the
 * new module the value the previous run made instead. In a production build `import.meta.hot` is
 * undefined and the value is simply made.
 */

/** The part of Vite's `import.meta.hot` the keeper uses. */
export interface HotContext {
  /** Data kept from one run of a module to the next run of the same module. */
  readonly data: Record<string, unknown>;
}

/**
 * The value kept under `key` by an earlier run of the calling module, else `make()`'s, kept for
 * the next run.
 *
 * @param hot The calling module's `import.meta.hot`, undefined outside the development server.
 */
export function hotKept<T>(hot: HotContext | undefined, key: string, make: () => T): T {
  if (hot === undefined) return make();
  const kept = hot.data[key];
  // A value of this key is only ever stored by this function, with the type `make` returns.
  const value = kept === undefined ? make() : (kept as T);
  hot.data[key] = value;
  return value;
}

/** A repeating look that belongs to whoever watches, not to one run of its module. */
export interface SharedTimer {
  /** How many watchers asked for it and have not stopped yet. */
  users: number;
  /** The `setInterval` handle while it runs. */
  handle: number | undefined;
}

/**
 * Starts `look` every `ms` milliseconds for one more watcher and returns the function that stops
 * it for that watcher; the timer stops when the last one does (and `onIdle` runs). Calling the
 * returned function twice counts once.
 */
export function watchShared(
  timer: SharedTimer,
  look: () => void,
  ms: number,
  onIdle?: () => void,
): () => void {
  timer.users += 1;
  look();
  timer.handle ??= window.setInterval(look, ms);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    timer.users = Math.max(0, timer.users - 1);
    if (timer.users > 0) return;
    if (timer.handle !== undefined) window.clearInterval(timer.handle);
    timer.handle = undefined;
    onIdle?.();
  };
}

/**
 * Runs a shared timer with this run's `look` from now on, if anybody watches: the new code of a
 * module that was hot updated takes over the timer the previous run started.
 */
export function takeOverShared(timer: SharedTimer, look: () => void, ms: number): void {
  if (timer.handle !== undefined) window.clearInterval(timer.handle);
  timer.handle = timer.users > 0 ? window.setInterval(look, ms) : undefined;
}
